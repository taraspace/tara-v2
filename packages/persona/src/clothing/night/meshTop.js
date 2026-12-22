import {regions as tee,finish as jerseyFinish,fibreNoise} from './longTee.js'
export {cut} from './longTee.js'

// The jersey lining is part of the torso cut. Only the arms use open net.
export const regions={
  ...tee,
  body:{...tee.body,name:'Lined body'},
  sleeves:{name:'Fine mesh',fabric:'lace',color:'#161515',fit:{length:100,ease:0},
    material:{opacity:.97,roughness:.85,laceScale:94,laceDensity:.56,weaveContrast:.04,weaveNormalStrength:.34}},
  seams:{...tee.seams,color:'#141214'}
}

// Two bias yarns. As a yarn approaches the width of a pixel, keep only the
// fundamental of the thread profile and integrate it over the pixel. The
// mean for each bias is its diameter divided by the distance to its neighbour.
// A tilted, folded or compressed diamond can resolve only one of its yarns.
const net=/* glsl */`{
  vec2 axis=clothUV*g_laceScale;
  vec2 net=vec2(axis.x+axis.y,axis.x-axis.y)*3.;
  // Measure before adding filtered flecks. Differentiating their pixel
  // footprints again is undefined on some WebGL implementations.
  vec2 span=sqrt(dFdx(net)*dFdx(net)+dFdy(net)*dFdy(net));
  vec2 drift=vec2(cottonFleck(axis*.77),cottonFleck(axis*.85+4.));
  net+=.18*drift;
  float slub=cottonFleck(axis*3.8);
  // The same courses span less cloth at the wrist. The fine yarns
  // compress against the binding and overlap towards the underarm seam.
  float gathered=1.-smoothstep(.032,.218,vFabricUV.y);
  float turn=1.-smoothstep(-.032,.003,vFabricUV.x-.021*gathered);
  // At the cuff the underarm seam falls loose. Its two walls already
  // contribute independently there, so avoid a second optical overlap.
  float loose=gathered*smoothstep(.021,.036,-vFabricUV.x);
  float overlap=turn*smoothstep(-.053,-.031,vFabricUV.x)*(1.-loose);
  float radius=(.016+.134*g_laceDensity)*(1.+.22*gathered+1.4*overlap+.28*overlap*gathered);
  // Paired filaments twist along each yarn and soften its silhouette.
  vec2 phase=net.yx*13.6;
  vec2 twist=sin(phase)*exp(-19.*span.yx*span.yx);
  vec2 width=min(vec2(.43),radius*(1.+.11*drift+.21*slub+.08*twist));
  vec2 aa=sqrt(.31*span*span+.27*width*width);
  vec2 dist=fract(net)-.5;
  vec2 strand=1.-smoothstep(width-aa,width+aa,abs(dist));
  strand=mix(strand,2.*width,.11);
  vec2 filtered=2.*width+.63662*sin(6.28318*width)*cos(6.28318*dist)*exp(-7.6*span*span);
  vec2 thread=clamp(mix(strand,filtered,smoothstep(vec2(.12),vec2(.29),span)),0.,1.);
  float netAlpha=1.-(1.-thread.x)*(1.-thread.y);
  diffuseColor.a*=1.-pow(max(.0001,1.-netAlpha),1.+(3.65-3.25*loose)*grazing*grazing);
  if(!g_normalMapSet&&!g_weaveNormalMapSet){
    vec2 cord=(dist/width+.25*twist)*strand*(1.-smoothstep(vec2(.11),vec2(.31),span));
    slope+=vec2(cord.x+cord.y,cord.x-cord.y)*(.58*relieved);
  }
}`
export function finish(material,region){
  if(region!=='sleeves')return jerseyFinish(material,region)
  const base=material.onBeforeCompile
  material.customProgramCacheKey=()=> 'humanoit-bias-net-2'
  material.onBeforeCompile=(shader,renderer)=>{
    base.call(material,shader,renderer)
    const start='float clothResolved(vec2 coord){'
    shader.fragmentShader=shader.fragmentShader
      .replace(start,fibreNoise+start)
      .replace('diffuseColor.a*=clothLace(clothUV);',net)
  }
}
