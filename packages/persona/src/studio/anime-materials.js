import {animeSurfaceGLSL,animeUniforms,updateAnimeUniforms} from './anime-lighting.js'
import {combLayer} from '../portrait/hair.js'
import {combLighting} from './combed-lighting.js'
import {materialVariants} from './material-variants.js'

// Work after the original shader has applied the artist's dye, maps,
// patterns, alpha tests, cutouts and diagnostic overlays. Only replace
// lighting. Yarn relief should not break a shadow band into tiny dots.
const fabric=/* glsl */`
${animeSurfaceGLSL}
uniform float animeSurfaceDetail;
vec3 animeMaterial(vec3 base,vec3 n,vec3 view,vec3 point,float access,float metal,float rough){
  // The same key and weaker reverse key as the skin, with a flatter
  // textile palette. A matte panel shouldn't carry plastic specular spots.
  vec3 key=animeDirect();
  float k=dot(n,key),r=.83*dot(n,animeCounter());
  float level=mix(k,r,smoothstep(-.12,.12,r-k))-.16*(1.-access);
  float aa=min(.21,.62*fwidth(level));
  float edge=max(.004+.26*animeSoftness*animeSoftness,aa);
  float middle=1.-smoothstep(.41-edge,.41+edge,level);
  float deep=1.-smoothstep(.04-edge,.04+edge,level);
  float wash=1.-smoothstep(-.28,.84,level);
  float shade=mix(wash,.69*middle+.31*deep,1.-pow(1.-animeBands,3.));
  // Lift dark dyes before building the cel palette. Multiplying nearly
  // black cloth by a shadow colour would erase the shape of its folds.
  float dark=1.-smoothstep(.01,.155,dot(base,vec3(.213,.715,.072)));
  vec3 tint=mix(vec3(.36,.40,.66),vec3(.63,.32,.40),animeWarmth);
  tint*=1.-.30*dark;
  vec3 light=base*vec3(1.08,1.096,1.16)+vec3(.02,.018,.028)*dark;
  light*=1.+.14*dark*smoothstep(.6,.88,level);
  vec3 day=animePalette(light,tint,shade);
  day*=1.-(1.-access)*(.17+.33*animeDetailInk);
  // A short, bright reflection distinguishes enamel, hardware and patent
  // trim from the much broader, weaker highlight on fabric.
  vec3 h=view+key;
  float spec=dot(n,h)/max(.0001,length(h));
  // A white specular step turns small folds on dark, semi-gloss fabric
  // into isolated dots. Widen that transition and tint it with the dye.
  float satin=dark*smoothstep(.22,.43,rough)*(1.-metal);
  edge=max(.006+.022*animeSoftness+.016*satin,min(.09,.63*fwidth(spec)));
  float boundary=.991-.087*rough;
  float shine=smoothstep(boundary-edge,boundary+edge,spec)*smoothstep(-.05,.3,dot(n,key));
  float polished=max(metal,1.-smoothstep(.10,.53,rough));
  vec3 dielectric=mix(vec3(.38),.08+1.2*light,satin);
  day+=animeHighlight*shine*access*mix(.29*light,mix(dielectric,.45+base,metal),polished);
  // Keep alternating reflected planes on hardware, even with a white
  // base colour. Matte fabrics and their print are unaffected.
  vec3 ray=reflect(-view,n);
  float panel=dot(ray,mat3(viewMatrix)*normalize(vec3(.45,1.,.25)));
  float gloss=1.-smoothstep(.13,.75,rough);
  float strip=1.-smoothstep(.09,.20,abs(panel+.33));
  float window=smoothstep(.09,.19,panel);
  vec3 silver=base*mix(vec3(.12,.10,.16),vec3(1.14),max(strip,window));
  day=mix(day,silver*access+animeHighlight*.78*shine,metal*gloss*.93);
  // Silhouettes follow the actual panel normal. Dye the stroke so a
  // black seam can't turn into a pale stripe when the light moves.
  vec3 ink=min(.24*day,vec3(.081,.041,.072));
  return mix(day,ink,.88*animeOutline(n,view,point));
}
`

const header='#include <clipping_planes_pars_fragment>'
const output='#include <opaque_fragment>'
function shade(shader,uniforms,comb){
  // Some eye overlays replace the entire physical shader with a depth
  // composite. They own their output and have no surface to relight.
  if(!shader.fragmentShader.includes(header)||!shader.fragmentShader.includes(output))return
  const {pigment,roughness='roughnessFactor',access='1.',lit='true'}=shader.surfaceInputs??{}
  const base=pigment?`mix(${pigment},diffuseColor.rgb,animeSurfaceDetail)`:'diffuseColor.rgb'
  Object.assign(shader.uniforms,uniforms)
  const helpers=comb?combLighting(shader,comb):fabric
  // The stock chunk populates material.transmission (including its map).
  // Custom optics can replace that chunk completely, leaving only the
  // authored transmission uniform. Never read the uninitialized field.
  const through=shader.fragmentShader.includes('#include <transmission_fragment>')?'material.transmission':'transmission'
  const light=comb?'animeCombed(nonPerturbedNormal,animeView,vViewPosition)':
    `animeMaterial(${base},nonPerturbedNormal,animeView,vViewPosition,${access},metalnessFactor,${roughness})`
  // Place helpers after Three's UV and vertex color varyings.
  shader.fragmentShader=shader.fragmentShader.replace(header,header+'\n'+helpers).replace(output,`
    if(${lit}){
      vec3 animeView=isOrthographic?vec3(0.,0.,1.):normalize(vViewPosition);
      vec3 toon=${light}+totalEmissiveRadiance;
      #ifdef USE_TRANSMISSION
        toon=mix(toon,outgoingLight,${through});
      #endif
      outgoingLight=toon;
    }
    ${output}`)
}

// A stage owns its preview programs. Never install a temporary lighting
// model on a shared library material or serialize it into a project. The
// main and comparison figures use the same world-space light and draft.
export function animeMaterials(){
  const uniforms=animeUniforms()
  const variants=materialVariants((shader,key,comb)=>shade(shader,uniforms,comb))
  const hidden=[]
  function surface(source,comb){
    if(source.defines?.STUDIO_PREVIEW)return null
    return comb?'anime-'+comb.role:'anime-surface'
  }
  function bind(mesh){
    if(!mesh.isMesh)return
    const comb=combLayer(mesh)
    if(comb?.role==='fiber'){
      hidden.push(mesh)
      mesh.visible=false
    }else variants.bind(mesh,surface,comb)
  }
  const restoreGeometry=[]
  function prepareFigure(figure,look){
    const portrait=figure.preparePortraitFit?.()
    if(portrait)restoreGeometry.push(portrait)
    const hair=figure.studio?.prepareAnime?.(look)
    if(hair)restoreGeometry.push(hair)
    figure.group.traverseVisible(bind)
  }
  function restore(){
    variants.restore()
    while(hidden.length)hidden.pop().visible=true
    while(restoreGeometry.length)restoreGeometry.pop()()
  }
  function prepare({pipeline,figure,reference,seat}){
    restore()
    variants.begin()
    updateAnimeUniforms(uniforms,pipeline.look)
    prepareFigure(figure,pipeline.look)
    if(reference)prepareFigure(reference,pipeline.look)
    seat?.traverseVisible(bind)
    variants.sweep()
  }
  return {prepare,restore,dispose(){restore();variants.dispose()}}
}
