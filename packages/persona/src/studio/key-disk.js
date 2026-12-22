import {ShaderChunk} from 'three'
import {keyDiameterLimit} from './close-light.js'
import {keyFlagReceiver} from './key-flag.js'

// A circular source with diameter D offsets each shadow ray by up to
// D/2 * (1/blockerDepth - 1/receiverDepth) at the unit projection plane.
// Perspective buffer depth is affine in reciprocal distance. This scale
// converts a packed depth difference directly to a radius in shadow UV.
export function keyDiskScale(key,diameter){
  if(!key?.isSpotLight||!key.castShadow||!Number.isFinite(diameter)||diameter<=0)return 0
  const {camera,focus}=key.shadow
  const width=2*Math.tan(key.angle*focus)
  return .0005*Math.min(keyDiameterLimit,diameter)*(1/camera.near-1/camera.far)/width
}

const disk=/* glsl */`
#if defined(USE_SHADOWMAP) && defined(SHADOWMAP_TYPE_PCF_SOFT) && !defined(USE_REVERSED_DEPTH_BUFFER) && NUM_SPOT_LIGHT_SHADOWS == 1 && NUM_DIR_LIGHT_SHADOWS == 0
#define CLOSE_KEY_DISK
uniform float keyDiskScale;
float diskVisibility=1.;
vec2 receiverSlope;
void prepareKeyDisk(vec4 clip){
  // Compute the receiver plane before branching on per-fragment visibility.
  vec3 p=clip.xyz/max(clip.w,.00001);
  vec3 dx=dFdx(p),dy=dFdy(p);
  float det=dx.x*dy.y-dy.x*dx.y;
  vec2 slope=vec2(dx.z*dy.y-dy.z*dx.y,dx.x*dy.z-dy.x*dx.z);
  receiverSlope=clamp(slope*sign(det)/max(abs(det),1.e-12),vec2(-.25),vec2(.25));
}
float keyDiskShadow(sampler2D depths,vec2 size,float strength,float bias,float unusedRadius,vec4 clip){
  if(clip.w<=0.)return 1.;
  vec3 p=clip.xyz/clip.w;
  p.z+=bias;
  if(any(lessThan(p,vec3(0.)))||any(greaterThan(p,vec3(1.))))return 1.;

  // Share 36 texels between Three's 3x3 PCF Soft footprint and a 5x5
  // footprint. Fractional border weights keep both fixed to the shadow grid.
  vec2 pixel=p.xy*size;
  vec2 f=fract(pixel+.5);
  vec2 origin=pixel-f;
  vec2 slope=receiverSlope/size;
  vec3 sum=vec3(0.);
  for(int j=-2;j<=3;j++)for(int i=-2;i<=3;i++){
    vec2 offset=vec2(i,j),d=offset-f;
    vec2 a=saturate(2.-abs(d)),b=saturate(3.-abs(d));
    float dz=p.z-unpackRGBAToDepth(texture2D(depths,(origin+offset)/size));
    float gap=dz+dot(slope,d);
    float blocker=b.x*b.y*(gap>0.?1.:0.);
    sum+=vec3(a.x*a.y*(dz>0.?1.:0.),blocker,blocker*max(0.,gap));
  }

  // Match the additional per-axis variance of a disk (r²/4). The two
  // box variances differ by 4/3 texel². Clamp at the larger footprint so
  // nearby contacts stay tight without a second shadow pass or jitter.
  float radius=keyDiskScale*size.y*sum.z/max(.00001,sum.y);
  float blend=saturate(radius*radius*(3./16.));
  diskVisibility=1.-strength*mix(sum.x/9.,sum.y/25.,blend);
  return diskVisibility;
}
#else
#define keyDiskShadow getShadow
#endif
`

// Change only the spot shadow call on this receiver. Keep directional
// shadow implementations and Three's shared chunks available to other draws.
const shadowPars='#include <shadowmap_pars_fragment>'
const begin='#include <lights_fragment_begin>'
const lighting=`
#ifdef CLOSE_KEY_DISK
  prepareKeyDisk(vSpotLightCoord[0]);
#endif
`+ShaderChunk.lights_fragment_begin.replace('getShadow( spotShadowMap[ i ]','keyDiskShadow( spotShadowMap[ i ]')

export function keyDiskReceiver(material){
  const scale={value:0}
  const flag=keyFlagReceiver(material)
  function update(value,key){
    flag.update(key)
    if((value>0)!==(scale.value>0)){
      if(value>0)material.defines.USE_KEY_DISK=1
      else delete material.defines.USE_KEY_DISK
      material.needsUpdate=true
    }
    scale.value=value
  }
  function compile(shader){
    // Keep the same uniform object on cached programs, including a round
    // trip through a profile that switches off shadow maps.
    shader.uniforms.keyDiskScale=scale
    if(scale.value>0)shader.fragmentShader=shader.fragmentShader
      .replace(shadowPars,shadowPars+'\n'+disk)
      .replace(begin,lighting)
    flag.compile(shader)
  }
  return {update,compile}
}
