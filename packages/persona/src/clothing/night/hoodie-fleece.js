// All fabric pieces use the same shader for a given set of texture slots.
// Select the finish per draw so a first wear only links that program once.
const piece={plain:0,body:1,pocket:2,ribbing:3,stitching:4,cord:5}

// Piece-dyed cotton loopback. Model the smooth knitted face separately
// from the deeper paired wales on the cuffs. Coordinates are metres along
// the panel, so the nap moves with the cloth and survives another fitting.
const cottonNoise=/* glsl */`
uniform int g_hoodiePiece;
float hoodieNoise(vec2 p){
  vec2 c=floor(p);
  vec2 t=fract(p);
  t=t*t*(3.-2.*t);
  return mix(mix(clothRandom(c),clothRandom(c+vec2(1.,0.)),t.x),
             mix(clothRandom(c+vec2(0.,1.)),clothRandom(c+1.),t.x),t.y)-.5;
}
`
const surface=/* glsl */`
  bool hoodieRib=g_hoodiePiece==${piece.ribbing};
  bool hoodiePouch=g_hoodiePiece==${piece.pocket};
  bool cotton=g_kind==(hoodieRib?FAB_RIB:FAB_JERSEY);
  if(cotton){
    vec2 q=clothUV*(hoodieRib?g_weaveTiling*.25:g_weaveTiling/14.);
    // The dye settles unevenly through the slubs. Cross-grain variation
    // is softer than the short, high-frequency flecks of brushed yarn.
    float fade=hoodieNoise(q*45.);
    float cloud=hoodieNoise(q*vec2(118.,91.));
    float rake=1.-clothResolved(q*289.);
    float nap=hoodieNoise(q*vec2(223.,163.))*clothResolved(q*149.);
    float lint=hoodieNoise(q*vec2(454.,516.))*clothResolved(q*266.);
    vec2 bias=mat2(.8,.6,-.6,.8)*q;
    float flake=hoodieNoise(bias*vec2(924.,1113.))*clothResolved(q*296.);
    float fleck=hoodieNoise(bias.yx*vec2(1966.,1740.))*clothResolved(q*667.);
    // At a grazing angle individual threads vanish in one direction
    // first. The longer slubs remain visible across the fold.
    float grain=.079*fade+(.048+.076*rake)*cloud+(.141+.112*rake)*nap
      +.25*lint+.73*flake+.36*fleck;
    if(hoodiePouch){
      // Subtle light flecks left by abrasion on the doubled outer pocket.
      grain+=.72*max(0.,cloud+.39*nap+.43*lint-.12);
      // The rubbed return around the pocket fades first at the roll.
      float edge=-vFabricUV.y*1000.;
      grain+=smoothstep(7.,11.,edge)*(.54+.62*exp(-.45*pow(abs(edge-14.),2.)));
    }
    float pad=0.;
    vec2 relief=vec2(0.);
    if(hoodieRib){
      float course=q.x*311.;
      float visible=1.-smoothstep(.22,.71,fwidth(course));
      float w=6.283185*course+.095*nap;
      float valley=cos(w);
      pad=(.41*valley-.22*cos(2.*w))*visible;
      relief.x=(.62*sin(w)-.26*sin(2.*w))*visible;
    }else if(g_hoodiePiece==${piece.stitching}){
      // Needles sink into the channel at each end of a 2.7 mm lockstitch.
      float stride=q.x*365.;
      float visible=1.-smoothstep(.24,.82,fwidth(stride));
      float bed=min(abs(abs(q.y)-.0026),abs(abs(q.y)-.0101));
      grain+=smoothstep(0.,.0015,-vFabricUV.y)*.41;
      float width=max(fwidth(q.y),.00018);
      float thread=(1.-smoothstep(.00017,.00039+width*.5,bed))*.0005/max(.0005,width);
      pad=thread*(.19+.49*cos(stride*6.283185)*visible);
      relief.x=.3*sin(stride*6.283185)*visible*thread;
    }else if(g_hoodiePiece==${piece.cord}){
      // Round drawcords show a fine crossing bias braid.
      vec2 braid=q*vec2(880.,765.);
      vec2 strand=6.283185*vec2(braid.x+braid.y,braid.x-braid.y);
      float visible=clothResolved(braid);
      pad=.22*(cos(strand.x)+cos(strand.y))*visible;
      relief=.27*sin(strand)*visible;
    }else{
      // A raised pair of short strokes at each knit loop. Let the
      // optional measured fleece swatch supply the smaller fibre normals.
      vec2 stitch=q*vec2(757.,938.);
      float visible=clothResolved(stitch);
      vec2 loop=stitch*6.283185;
      float leg=loop.x+.87*sin(loop.y)*sin(loop.x);
      pad=.24*cos(leg)*visible;
      relief=.3*vec2(sin(leg),cos(loop.y)*sin(loop.x))*visible;
    }
    if(!g_normalMapSet&&!g_weaveNormalMapSet)
      slope+=(relief+vec2(lint,flake)*.32)*relieved;
    if(!g_roughnessMapSet)
      roughnessFactor+=.11*nap+.07*lint;
    if(!g_colorMapSet){
      float k=clamp(g_weaveContrast*19.,0.,2.);
      diffuseColor.rgb*=max(.16,1.+k*(grain+pad));
      // Brushed cotton catches a soft rim along the mobile fold crests.
      diffuseColor.rgb*=1.+(1.65+.72*nap+.43*cloud)*grazing*(.38+.62*grazing);
    }
  }
`

export function finish(material,region){
  if(region==='hardware')return
  const compile=material.onBeforeCompile,cache=material.customProgramCacheKey
  material.customProgramCacheKey=()=>cache.call(material)+'-hoodie-loopback'
  material.onBeforeCompile=(shader,renderer)=>{
    compile.call(material,shader,renderer)
    shader.uniforms.g_hoodiePiece={value:piece[region]??piece.plain}
    const normal='normal=clothUnit(yarnBasis*vec3(slope*g_normalStrength,1.));'
    shader.fragmentShader=shader.fragmentShader
      .replace('void main() {',cottonNoise+'\nvoid main() {')
      .replace(normal,surface+'\n'+normal)
      .replace('#include <lights_physical_fragment>',`
        #include <lights_physical_fragment>
        if(cotton){
          // Loose nap interrupts the smooth grazing reflection, especially
          // along the wales of the rib knit. Keep the soft dye rim above.
          material.specularColor*=mix(.22,1.,metalnessFactor);
          material.specularF90*=mix(.095,1.,metalnessFactor);
        }
        if(g_hoodiePiece==${piece.body}){
          // A second ply blocks most of the remaining indirect bounce deep
          // inside the pouch. This follows the opening as the wearer moves.
          float insidePocket=smoothstep(.93,1.,vOcclusion);
          material.diffuseColor*=1.-.84*insidePocket;
          material.specularColor*=1.-.84*insidePocket;
        }
        // Ambient light reaching the reverse of the folded hand opening.
        if(hoodiePouch&&cotton&&!gl_FrontFacing)material.diffuseColor*=.15;
      `)
  }
}
