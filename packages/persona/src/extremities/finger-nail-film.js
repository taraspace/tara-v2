import {BufferAttribute,Color,Vector3,Vector4} from 'three'
import {cuticleShader} from './finger-cuticle.js'
import {clamp,smooth} from '../math/mesh.js'

const films=new WeakMap()

// Treat the air-backed margin as a thin scattering sheet. The backing and
// cast shadow stay in place when a lamp or the viewing direction changes.
const functions=`
varying vec4 vNailGap, vPalm;
uniform vec3 edgeDelta, palmColor;
uniform float nailClarity, nailBacking;
vec3 throughLight=vec3(0.);
void plateDirect(IncidentLight lamp,vec3 P,vec3 N,vec3 V,vec3 coat,
                 PhysicalMaterial M,inout ReflectedLight reflected){
  #ifdef USE_CLEARCOAT
    // The real emitter has finite area. Keep a delta light from burning
    // through a softer studio catchlight when viewed under magnification.
    M.clearcoatRoughness=max(.235,M.clearcoatRoughness);
  #endif
  RE_Direct_Physical(lamp,P,N,V,coat,M,reflected);
  throughLight+=lamp.color*(.25*RECIPROCAL_PI*pow2(1.-dot(N,lamp.direction)));
}
#undef RE_Direct
#define RE_Direct plateDirect

// Approximate the opposite palm as a diffuse sphere. Its apparent area
// and orientation change with the hands, independently of the camera.
float palmPhase(vec3 toNail,vec3 L){
  float c=clamp(dot(toNail,L),-1.,1.);
  return (2./3.)*RECIPROCAL_PI*(sqrt(max(0.,1.-c*c))+(PI-acos(c))*c);
}
vec3 palmLight(vec3 P,vec3 N,float air){
  if(vPalm.w<=0.)return vec3(0.);
  vec3 delta=P-vPalm.xyz;
  float coverage=pow2(vPalm.w)/(pow2(vPalm.w)+dot(delta,delta));
  if(coverage<.004)return vec3(0.);
  vec3 dir=delta*inversesqrt(max(dot(delta,delta),1e-9));
  vec3 power=vec3(0.);
  IncidentLight lamp;
  #if NUM_SPOT_LIGHTS>0
    for(int i=0;i<NUM_SPOT_LIGHTS;i++){
      getSpotLightInfo(spotLights[i],vPalm.xyz,lamp);
      power+=lamp.color*palmPhase(dir,lamp.direction);
    }
  #endif
  #if NUM_DIR_LIGHTS>0
    for(int i=0;i<NUM_DIR_LIGHTS;i++){
      getDirectionalLightInfo(directionalLights[i],lamp);
      power+=lamp.color*palmPhase(dir,lamp.direction);
    }
  #endif
  float r=sqrt(coverage),c=dot(dir,N);
  float facing=(max(0.,r-c)+nailBacking*mix(.72,.96,air)*max(0.,r+c))/(1.+r);
  return power*palmColor*(RECIPROCAL_PI*coverage*facing);
}
`

// The transition measures about a millimetre on the living bed. Evaluate
// it after interpolation to keep the curve smooth across coarse triangles.
const edge=`
float gap=vNailGap.x;
float air=mix(smoothstep(-.88,.88,gap),smoothstep(-3.2,3.2,gap),.31);
air=mix(air,vNailGap.y,.05);
diffuseColor.rgb+=edgeDelta*(air-vNailGap.y)*vNailGap.z;
`

const layer=`
// The existing, longitudinal relief map also controls the fraction of
// light scattered back at the surface versus transmitted through the plate.
float grooves=clamp(roughnessFactor/max(roughness,.05)-.855,-.2,.2);
float path=1.+grooves*.85;
vec3 scatter=(1.-foldWeight)*palmLight(geometryPosition,geometryNormal,air)
            +air*nailClarity*.46*throughLight/path;
reflectedLight.directDiffuse+=material.diffuseColor*scatter;
reflectedLight.indirectDiffuse*=mix(1.,mix(.54,1.02,air),nailBacking*(1.-foldWeight));
reflectedLight.directDiffuse*=mix(1.,path,nailBacking*(.26+.74*air));
`

// Transmit the background beyond the actual fingertip, where the pad can
// no longer show through. Let the clearcoat reflection remain undimmed.
const tip=`
float facing=saturate(dot(geometryNormal,geometryViewDir));
float pass=.48*nailClarity/path*smoothstep(1.,1.15,vNailGap.w)*(1.-pow(1.-facing,5.));
diffuseColor.a*=1.-pass;
outgoingLight/=1.-pass;
#ifndef TONE_MAPPING
  // Let each channel approach white independently. One hot colour
  // channel can otherwise carve a dark pin out of a white reflection.
  vec3 shoulder=max(vec3(0.),outgoingLight-.68);
  outgoingLight-=shoulder*shoulder/(.32+shoulder);
#endif
`

export function nailFilm(body,map,thickness){
  const name=key=>body.jointNames.indexOf(key+(map.side==='left'?'_r':'_l'))*3
  const wrist=name('hand'),middle=name('middle_01'),index=name('index_01'),little=name('pinky_01')
  const a=new Vector3(),b=new Vector3()
  const center=new Vector4(0,0,0,0)
  const uniforms={skinDisc:{value:center},palmColor:{value:new Color()},edgeDelta:{value:new Vector3()},nailClarity:{value:0},nailBacking:{value:1}}
  function update(joints,{origin,x,y,z}){
    if(!joints||Math.min(wrist,middle,index,little)<0||Math.max(wrist,middle,index,little)+2>=joints.length){center.w=0;return}
    const radius=.7*a.fromArray(joints,index).distanceTo(b.fromArray(joints,little))
    a.fromArray(joints,wrist).lerp(b.fromArray(joints,middle),.5).sub(origin)
    center.set(a.dot(x),a.dot(y),a.dot(z),radius)
  }
  function set(enamel,skin,edge,bed,polish,tint,sheer){
    films.set(enamel,uniforms)
    uniforms.palmColor.value.copy(skin)
    const base=bed.clone().lerp(polish,tint)
    uniforms.edgeDelta.value.set(edge.r-base.r,edge.g-base.g,edge.b-base.b)
    // Additional keratin and opaque polish both attenuate transmission.
    uniforms.nailClarity.value=Math.min(1,(1-tint)*sheer*Math.exp(1.1*(.45-thickness)))
    uniforms.nailBacking.value=Math.min(1,2*(1-tint))
    const transparent=uniforms.nailClarity.value>0
    if(enamel.transparent!==transparent){
      enamel.transparent=transparent
      enamel.needsUpdate=true
    }
  }
  function compile(shader){
    Object.assign(shader.uniforms,uniforms)
    shader.vertexShader=shader.vertexShader.replace('void main() {',`
      attribute vec4 nailGap;
      uniform vec4 skinDisc;
      varying vec4 vNailGap,vPalm;
      void main() {
        vNailGap=nailGap;
        vPalm=vec4((modelViewMatrix*vec4(skinDisc.xyz,1.)).xyz,skinDisc.w*length(modelViewMatrix[0].xyz));
    `)
    const color='#include <color_fragment>',ao='#include <aomap_fragment>',opaque='#include <opaque_fragment>'
    shader.fragmentShader=shader.fragmentShader
      .replace('void main() {',functions+'\nvoid main() {')
      .replace(color,color+'\n'+edge)
      .replace(ao,layer+'\n'+ao)
      .replace(opaque,tip+'\n'+opaque)
    cuticleShader(shader)
  }
  return {compile,set,update}
}

// Bake the bed transition and normal-incidence transmission into a GLB
// geometry clone. Keep the camera, reflected lights and palm out of albedo.
export function portableNailFilm(geometry,enamel){
  const gap=geometry.getAttribute('nailGap')
  if(!gap)return
  geometry.deleteAttribute('nailGap')
  geometry.deleteAttribute('nailFold')
  const film=films.get(enamel)
  if(!film)return // Clay has no film.
  const rgb=geometry.getAttribute('color'),edge=film.edgeDelta.value
  const rgba=new BufferAttribute(new Float32Array(rgb.count*4),4)
  // The folds share some vertices with the enamel. Keep them opaque.
  const fold=new Uint8Array(rgb.count)
  for(const group of geometry.groups)if(group.materialIndex===1){
    for(let i=group.start;i<group.start+group.count;i++)fold[geometry.index.getX(i)]=1
  }
  const material=enamel.clone()
  material.transparent=false
  for(let i=0;i<rgb.count;i++){
    const d=gap.getX(i),base=gap.getY(i)
    const air=.69*smooth(-.88,.88,d)+.31*smooth(-3.2,3.2,d)
    const correction=fold[i]?0:.95*(air-base)*gap.getZ(i)
    const pass=fold[i]?0:.48*film.nailClarity.value*smooth(1,1.15,gap.getW(i))
    rgba.setXYZW(i,
      clamp(rgb.getX(i)+edge.x*correction,0,1),
      clamp(rgb.getY(i)+edge.y*correction,0,1),
      clamp(rgb.getZ(i)+edge.z*correction,0,1),1-pass)
    if(rgba.getW(i)<1)material.transparent=true
  }
  geometry.setAttribute('color',rgba)
  return material
}
