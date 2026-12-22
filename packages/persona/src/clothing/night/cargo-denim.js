// Use a per-material uniform for the cut piece. Compiling the entire cloth
// and lighting shader for every kind of trim stalls the first wear.
const piece={whole:0,pockets:1,seams:2,stitches:3,waistband:4}

// Workwear fades most on the lap, seat, knee and exposed ridges of felled
// seams. Keep wear in pattern space, so posing cannot slide it over a fold.
const noise=/* glsl */`
  uniform int g_cargoPiece;
  float yarnBath(vec2 p){
    vec2 i=floor(p),f=smoothstep(0.,1.,fract(p));
    float a=mix(clothRandom(i),clothRandom(i+vec2(1,0)),f.x);
    float b=mix(clothRandom(i+vec2(0,1)),clothRandom(i+1.),f.x);
    return mix(a,b,f.y)-.5;
  }
  float rub(float d){return exp(-d*d);}
`

const panels=/* glsl */`
  float coordinate=abs(warp.x);
  float h=warp.y;
  float spread=coordinate+.019*cloud+.009*silt;
  float leg=spread-.159-.022*sin(h*21.+sign(warp.x));
  float lap=rub((h-.468)/.161);
  float knee=rub((h+.81*leg-.642)/.123);
  float front=rub(leg/.067);
  float outer=rub((spread-.251)/.057);
  float rear=rub((spread-.45)/.081);
  float ruboff=.42+front*(1.94*lap+1.52*knee)+.57*rear*rub((h-.36)/.23);
  ruboff+=outer*(3.48*rub((h-.249)/.104)+.08*lap);
  float panel=rub((spread-.247)/.033);
  ruboff*=1.-.52*panel*rub((h-.406)/.124);
  ruboff+=1.36*rub((coordinate-.261)/.035)*rub((h-.331)/.089);
  // Whiskers radiate from the thigh dart. The protected back of the
  // thigh retains dye, the pocket opening and compressed dart wear first.
  float pull=h-(spread-.202)*.76+.004*silt;
  float dart=rub((coordinate-.169-.118*(h-.245))/.012);
  float drag=(rub((pull-.247)/.007)+rub((pull-.278)/.006)+rub((pull-.321)/.009));
  ruboff+=1.86*drag*rub((spread-.195)/.046)+1.7*dart*rub((h-.319)/.094);
  ruboff*=1.-.41*rub((spread-.211)/.035)*rub((h-.416)/.095);
  float edge=leg*(1.62-.36*sign(warp.x))+h-.671+.005*silt;
  ruboff+=2.27*rub(edge/.019)*rub((leg-.012)/.051);
  ruboff+=.74*rub((spread-.034)/.031)*rub((h-.268)/.141);
  float shin=rub((h-.80)/.15);
  ruboff+=shin*(.35+.45*cos(76.*spread+19.*h+cloud))*(1.-rear);
  // Slub in the warp and abrasion over compressed lap folds.
  float ridges=h+.036*smoothstep(0.,.188,coordinate)-.005*silt+.006*cos(coordinate*31.+sign(warp.x));
  float whisker=(1.08+1.41*rub((ridges-.238)/.007)+1.22*rub((ridges-.271)/.009)
      +1.25*rub((ridges-.309)/.008)+.8*rub((ridges-.356)/.009));
  ruboff*=mix(1.,whisker,rub((h-.261)/.099)*rub((spread-.11)/.114));
  float dartPull=h-.45*(coordinate-.192)+.004*silt;
  ruboff+=rub((spread-.20)/.031)*(2.12*rub((dartPull-.273)/.006)+1.64*rub((dartPull-.317)/.009));
  ruboff*=1.-.43*rub((coordinate-.052)/.054)*rub((h-.282)/.084);
  // The seam edge is pale on the return next to a compressed dark trough.
  float crest=rub((h+1.31*leg-.568+.017*cloud)/.055);
  ruboff+=.53*front*crest+.73*shin*rub((leg+.92*(h-.814))/.029);
  float ankle=h+.038*cos(10.47*coordinate)+.003*silt;
  ruboff+=front*(.41*rub((ankle-.922)/.026)+1.11*rub((h-.994)/.018));
  float outseam=coordinate-.2553+.0054*sin((h-.805)*31.+sign(warp.x))+.001*silt;
  ruboff+=.94*rub((outseam+.009)/.003)*rub((h-.873)/.112);
  ruboff*=1.-.56*rub(outseam/.005)*rub((h-.873)/.112);
  float stack=h+.047*cos(10.47*coordinate);
  ruboff+=rub((coordinate-.27)/.12)*(.82*rub((stack-.934)/.016)+.48*rub((stack-.983)/.014));
  float seam=abs(coordinate-.3);
  float exposed=rub((seam-.007+.001*silt)/.0026);
  ruboff+=exposed*(.96+1.03*silt)+.54*rub((coordinate-.024)/.008)*rub((h-.222)/.077);
  // A wide, broken wash on the stretched seat, tapering before the knee.
  float seat=smoothstep(.312,.362,coordinate)*rub((h-.264)/.153);
  ruboff*=max(.28,1.+seat*(.32+.61*silt+.63*lint+.27*slub));
  denimWear*=ruboff;
  if(!g_colorMapSet)diffuseColor.rgb*=1.+vec3(.046,0.,-.096)*smoothstep(.68,2.1,ruboff);
`

// Pocket pieces keep independent coordinates. The radial wear on a
// turned corner continues onto its raised face, beside a darker seam.
const pockets=/* glsl */`
  float spot=yarnBath(warp*vec2(195.,110.));
  float wearPatch=.73+1.06*smoothstep(-.11,.41,cloud+.52*silt);
  if(warp.x>2.96){
    float across=warp.x-3.;
    float seam=rub((warp.y-.008+.001*spot)/.003);
    float rim=rub((across-.006+.001*silt)/.002);
    float fade=1.32+.55*silt+.43*spot+.58*lint+.26*slub;
    wearPatch*=max(.28,fade);
    wearPatch+=(seam+rim)*(1.43+.76*spot);
  }else if(warp.x>2.){
    float placket=warp.x>2.19?warp.x-2.20:warp.x-2.10;
    float stripe=rub((placket-.008+.002*silt)/.005);
    float barb=rub((warp.y-.092+.003*cloud)/.006);
    float scuff=rub((warp.y-.047)/.032);
    wearPatch*=.31+.48*barb+stripe*(.52+1.61*scuff)*(.82+spot+.89*silt);
  }else if(warp.x>.98){
    bool flap=warp.x>1.45;
    float u=mod(warp.x-(flap?1.50:1.),.22);
    float lengthwise=warp.y;
    float side=min(u,(flap?.157:.167)-u);
    float edge=rub((side-.008+.002*spot)/.005);
    float lip=rub((lengthwise-(flap?.054:.148)+.002*spot)/.005);
    float raised=rub((u-.085+.009*silt)/.017);
    float along=rub((u-.039+.008*silt)/.014);
    float bottom=rub((lengthwise-.126+.043*along)/.038);
    wearPatch=mix(wearPatch,1.,.60);
    if(!flap){
      float gather=lengthwise+.95*(u-.13)-.078+.005*spot;
      float tuck=rub((abs(u-.084)-.017+.002*silt)/.005);
      wearPatch*=.83+.49*raised+.37*along+.29*bottom;
      wearPatch*=1.-.54*tuck;
      wearPatch+=1.61*edge*(1.1+spot)+1.71*rub(gather/.011)*rub((u-.126)/.031);
      wearPatch+=2.35*rub((abs(u-.084)-.006+.0007*spot)/.0022)*(1.+.42*cos(1330.*lengthwise));
    }else{
      float crease=lengthwise+.38*abs(u-.073);
      wearPatch*=.52+1.41*edge+.63*rub((crease-.043)/.013);
      float stitches=cos(1610.*u+.81*spot);
      wearPatch+=2.31*rub((lengthwise-.051+.001*silt)/.0024)*(1.+.73*stitches);
      wearPatch*=1.-.50*rub((lengthwise-.046+.001*silt)/.002);
    }
    wearPatch+=lip*(1.64+spot);
    wearPatch*=max(.45,1.05+.28*silt+.32*spot+.19*lint);
  }else if(warp.x>.82){
    wearPatch*=.91+1.89*rub((warp.y-.007+.002*silt)/.004);
  }else if(warp.x>.595){
    wearPatch*=1.95+1.41*rub((warp.y-.014+.006*cloud)/.006);
    wearPatch*=1.-.83*rub((warp.y-.034)/.009);
  }
  else if(warp.x<.032){
    // Whiskering across the fly roll and exposed lip.
    wearPatch*=.71+1.76*rub((warp.x-.006+.002*silt)/.004);
  }
  denimWear*=wearPatch;
`

const trim=/* glsl */`
  float puckering=yarnBath(warp*vec2(316.,151.))+.74*yarnBath(warp*vec2(463.,316.));
  float thread=.54+.73*smoothstep(-.26,.39,puckering+.24*silt);
  if(warp.y>1.9){
    float tooth=cos(884.*warp.x+1.32*silt);
    thread*=1.53+1.01*tooth+.91*rub((warp.y-2.012)/.003);
  }
  denimWear*=thread;
`
const twill=/* glsl */`
  if(g_kind==FAB_DENIM){
    // Three warp floats and one weft float. Filter the fine crossing and
    // the four-pick diagonal independently as the viewing distance grows.
    vec2 pick=clothUV*vec2(1560.,1290.)*(g_weaveTiling/12.);
    float diagonal=(pick.x-pick.y)*1.5708;
    float ridge=clothResolved(pick*.31);
    vec2 crossing=sin(6.283185*pick)*clothResolved(pick);
    float over=smoothstep(-.78,-.53,cos(diagonal));
    vec2 crown=crossing*vec2(over,1.-over);
    if(!g_normalMapSet&&!g_weaveNormalMapSet){
      slope+=g_weaveNormalStrength*(.32*crown+.26*ridge*sin(diagonal)*vec2(1.,-.73));
    }
    if(!g_colorMapSet)diffuseColor.rgb*=max(.16,1.+g_weaveContrast*
      (3.1*ridge*cos(diagonal)+4.3*ridge*(.75-over)+1.6*(crown.x+crown.y)));
  }
`

export function finish(material,region){
  if(region==='hardware'){
    const compile=material.onBeforeCompile
    material.customProgramCacheKey=()=>'cargo-dished-studs'
    material.onBeforeCompile=(shader,renderer)=>{
      compile.call(material,shader,renderer)
      shader.fragmentShader=shader.fragmentShader.replace('#include <opaque_fragment>',`
        if(g_diagnostic==0){
          float ring=1.-smoothstep(.15,.8,vOcclusion);
          outgoingLight*=mix(1.,.032+1.43*ring,metalnessFactor);
        }
        #include <opaque_fragment>`)
    }
    return
  }
  if(!Object.hasOwn(piece,region))return
  const compile=material.onBeforeCompile,cache=material.customProgramCacheKey
  material.customProgramCacheKey=()=>cache.call(material)+'-cargo-textiles'
  material.onBeforeCompile=(shader,renderer)=>{
    compile.call(material,shader,renderer)
    shader.uniforms.g_cargoPiece={value:piece[region]}
    shader.fragmentShader=shader.fragmentShader
      .replace('vec3 clothHeat(',noise+'vec3 clothHeat(')
      .replace('if(g_kind==FAB_DENIM)diffuseColor.rgb+=vec3(.041,.044,.047)*max(0.,microLoop);',twill)
      .replace('#include <lights_physical_fragment>',`
        bool cargoFinish=g_kind==(g_cargoPiece==${piece.stitches}?FAB_WOVEN:FAB_DENIM);
        if(cargoFinish){
          vec2 warp=vFabricUV;
          float cloud=.79*yarnBath(warp*vec2(24.,19.))+.54*yarnBath(warp*vec2(46.,32.));
          float silt=.74*yarnBath(warp*vec2(123.,94.))+.59*yarnBath(warp*vec2(265.,120.));
          float slub=yarnBath(warp*vec2(530.,58.));
          float lint=yarnBath(warp*vec2(746.,370.));
          float grain=.31*slub+.84*lint;
          float denimWear=max(.21,1.+.43*cloud+.42*silt+1.06*grain);
          if(g_cargoPiece==${piece.whole}){
            ${panels}
          }else if(g_cargoPiece==${piece.pockets}){
            ${pockets}
          }else if(g_cargoPiece==${piece.seams}){
            ${trim}
          }else if(g_cargoPiece==${piece.stitches}){
            denimWear*=.27+.52*smoothstep(.03,.37,fract(warp.x*276.));
          }else{
            denimWear*=.97+.46*cloud;
          }
          if(!g_colorMapSet) diffuseColor.rgb*=max(.064,denimWear);
          if(!g_roughnessMapSet)roughnessFactor=clamp(roughnessFactor+.11*grain+.08*cloud,.06,1.);
        }
        #include <lights_physical_fragment>
        if(cargoFinish)material.specularColor*=.38;`)
  }
}
