import {animeSurfaceGLSL} from './anime-lighting.js'

// The fitted comb and the gathered roll have their own centres. Shade a
// smooth guide for the large lit shapes and use the actual surface normal
// for small crease accents and silhouettes. The original, finely textured
// comb and its transparency are still the Realistic and export inputs.
export function combLighting(shader,{center,dye}){
  shader.uniforms.combCenter={value:center}
  shader.uniforms.combDye={value:dye}
  const anchor='#include <begin_vertex>'
  shader.vertexShader=`
    uniform vec3 combCenter;
    varying vec3 vCombGuide;
  `+shader.vertexShader.replace(anchor,anchor+`
    vCombGuide=normalize(normalMatrix*(position-combCenter));
  `)
  return `
  ${animeSurfaceGLSL}
  uniform vec3 combDye;
  varying vec3 vCombGuide;
  vec3 animeCombed(vec3 n,vec3 view,vec3 point){
    vec3 radial=normalize(vCombGuide);
    vec3 guide=normalize(mix(radial,n,.19));
    float direct=dot(guide,animeDirect()),back=.74*dot(guide,animeCounter());
    float level=mix(direct,back,smoothstep(-.1,.1,back-direct));
    float soft=.024+.13*animeSoftness;
    float mid=smoothstep(.28-soft,.28+soft,level);
    float lit=smoothstep(.56-soft,.56+soft,level);
    float band=mix(smoothstep(-.35,.85,level),.54*mid+.46*lit,animeBands);
    vec3 dye=combDye*vec3(.88,.92,1.02)+vec3(.014,.011,.022);
    vec3 paint=animePalette(dye,animeHairTint(),1.-band);
    // The comb chart follows the sweep, including the whorl. Reserve
    // dark lines for the valleys and break the shine into tapered flecks.
    vec2 uv=vMapUv;
    float flow=uv.x+.11*sin(uv.x*3.14159+uv.y*2.);
    float lane=abs(fract(flow)-.5);
    float aa=min(.14,.68*fwidth(flow));
    float valley=smoothstep(.443-aa,.48+aa,lane);
    float ridge=smoothstep(.79,.976,dot(n,radial));
    paint*=1.-animeDetailInk*(.18*valley+.22*(1.-ridge));
    float crest=dot(guide,viewMatrix[1].xyz)-.39-.36*sin(animeElevation)+.11*(direct-.6);
    float phase=flow-.46*crest;
    float seed=.5+.5*cos(2.618*floor(phase)+.81);
    float dash=abs(fract(phase)-.46);
    float taper=abs(crest+.046*(seed-.5))+.22*dash;
    float width=.014+.057*seed;
    float shine=1.-smoothstep(width-.012,width+.006+aa*.15,taper);
    float gleam=.13*(1.-smoothstep(.09,.23,abs(crest)));
    float facing=smoothstep(.08,.53,dot(view,guide))*smoothstep(.1,.52,level);
    vec3 reflection=mix(sqrt(min(dye,vec3(1.))),vec3(1.,.955,.97),.61);
    paint=mix(paint,reflection,facing*animeHighlight*(.95*shine+gleam));
    float edge=animeOutline(n,view,point)*smoothstep(.58,.93,dot(n,radial));
    return mix(paint,.18*paint,.84*edge);
  }
  `
}
