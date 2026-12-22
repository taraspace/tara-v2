import * as T from 'three'
import {scalpOrigin,scalpProjectionGLSL} from './scalp-field.js'
import {fitHeadwear,headwearGLSL} from './headwear.js'
import {animePaletteGLSL,animeUniforms,updateAnimeUniforms} from '../studio/anime-lighting.js'

const vertex=`
attribute vec3 guide;
attribute vec4 stroke;
varying vec3 tint,n,radial,eye;
varying vec4 lock;
uniform vec3 skinOrigin;
uniform sampler2D skinRadius;
uniform bool cover;
uniform float animeInk;
${headwearGLSL}
${scalpProjectionGLSL}
void main(){
  vec3 p=position,d=p-skinOrigin;
  if(cover&&d.y>-.135&&length(d)<.2)
    p=projectScalp(p,d,max(.0001,length(d)),.001);
  vec4 mv=modelViewMatrix*vec4(p,1.);
  tint=color;
  n=normalize(normalMatrix*normal);
  vec3 r=mix(d,guide-skinOrigin,.24);
  r.y=max(0.,r.y);
  radial=normalize(normalMatrix*(r+vec3(0.,.00001,0.)));
  lock=stroke;
  eye=isOrthographic?vec3(0.,0.,1.):normalize(-mv.xyz);
  #ifdef INK
    // Push the flipped shell behind the hair. Nearby masses intersect
    // without dark seams; exposed tips and silhouettes retain their ink.
    float taper=.32+.68*(1.-smoothstep(.78,1.,lock.y));
    mv.xyz+=.0018*animeInk*taper*n-.012*eye;
  #endif
  gl_Position=projectionMatrix*mv;
}`

const contour=`
varying vec3 tint;
void main(){
  gl_FragColor=vec4(.115*tint+vec3(.012,.007,.013),1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`

const fragment=`
${animePaletteGLSL}
uniform float gloss,depthStrength,chroma;
varying vec3 tint,n,radial,eye;
varying vec4 lock;
float blade(float x,float arc,float center,float width,float height){
  float d=abs(x-center+.52*arc)/width+pow(abs(arc/height),1.75);
  float pixel=max(.07,.55*fwidth(d));
  return 1.-smoothstep(1.-pixel,1.+pixel,d);
}
void main(){
  vec3 N=normalize(n),R=normalize(radial),V=normalize(eye);
  vec3 key=animeDirect(),fill=animeCounter();
  float seed=lock.z-.5;
  vec3 normal=normalize(.61*R+.39*N);
  float k=dot(normal,key),r=.84*dot(normal,fill);
  float level=mix(k,r,smoothstep(-.13,.13,r-k))+.125*seed;
  float x=lock.x,t=lock.y;
  float edge=smoothstep(.59,.94,abs(x));
  float ambient=(1.-lock.w)*depthStrength;
  level-=.145*edge+.28*ambient;
  float spread=max(.006+.11*animeSoftness*animeSoftness,min(.14,.75*fwidth(level)));
  float dark=1.-smoothstep(.46-spread,.46+spread,level);
  float deep=1.-smoothstep(.16-spread,.16+spread,level);
  float shade=mix(1.-smoothstep(-.11,.93,level),.63*dark+.37*deep,.57+.43*animeBands);
  vec3 day=tint*vec3(1.023,1.029,1.049)+vec3(.006,.005,.01);
  float luma=dot(day,vec3(.213,.715,.072));
  day=mix(day,vec3(luma),.24*chroma*smoothstep(.14,.7,luma));
  vec3 rgb=animePalette(day,animeHairTint(),shade);
  rgb*=1.-.46*animeShadow*ambient;
  // A sparse, tapered inline on the valley of selected locks. Keep the
  // geometric normal for ink, separate from the broad lighting normal.
  float y=t-.42+.28*seed;
  float ridge=blade(x,.16*y,.64+.29*seed,.049,.056);
  float side=smoothstep(.26,.74,dot(N,V));
  rgb*=1.-animeDetailInk*(.31*edge+.64*ridge*side);
  float rise=dot(R,viewMatrix[1].xyz);
  float arc=rise-.27-.42*sin(animeElevation)+.13*(k-.55)+.125*seed-.035*x*x;
  float center=.46*seed;
  float crest=blade(x,arc,center,.23,.108-.09*seed);
  crest+=.92*blade(x,arc+.022,center+.34,.074,.069);
  crest+=.79*blade(x,arc-.02,center-.34,.053,.046);
  float shine=gloss*animeHighlight*smoothstep(.21,.73,level)*smoothstep(.23,.78,dot(V,normal))*(1.-.34*ambient)*smoothstep(0.,.09,t);
  float halo=exp(-54.*arc*arc)*(1.-.63*x*x);
  rgb+=max(vec3(0.),1.-rgb)*shine*(1.78*crest*side+.44*halo);
  gl_FragColor=vec4(rgb,1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`

export function illustratedMesh(g,skinRadius){
  const uniforms={...animeUniforms(),gloss:{value:0},depthStrength:{value:0},chroma:{value:0},skinOrigin:{value:new T.Vector3(...scalpOrigin)},
    hairCover:{value:new T.Vector4()},cover:{value:false},skinRadius}
  const material=new T.ShaderMaterial({name:'Illustrated locks',uniforms,vertexColors:true,vertexShader:vertex,fragmentShader:fragment})
  const mesh=new T.Mesh(g,material)
  mesh.name='Illustrated locks';mesh.frustumCulled=false
  const ink=new T.ShaderMaterial({name:'Lock contour',uniforms,defines:{INK:1},side:T.BackSide,vertexColors:true,vertexShader:vertex,fragmentShader:contour})
  const outline=new T.Mesh(g,ink)
  outline.frustumCulled=false
  mesh.add(outline)
  function update(look){
    updateAnimeUniforms(uniforms,look)
    outline.visible=uniforms.animeInk.value>0
    uniforms.gloss.value=.35+.008*look.groom.gloss
    fitHeadwear(uniforms.hairCover.value,look.hairCover)
    uniforms.cover.value=!!look.hairCover
    const s=look.groom
    uniforms.depthStrength.value=(s.strandDepth??65)*.01
    uniforms.chroma.value=(s.strandChroma??0)*.01
  }
  return {mesh,update,dispose(){material.dispose();ink.dispose()}}
}
