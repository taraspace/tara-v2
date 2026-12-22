// The directional light uses a 2.8 m wide orthographic shadow frustum.
// Three's PCF Soft path leaves shadowRadius unused. For this rig express it
// as the filter radius in shadow texels at a 10 cm caster/receiver gap.
// A receiver just under a cuff should see a sharp edge, while a skirt
// several centimetres above a leg should cast a gradual penumbra.
export function softboxRadius(shadow){
  const {camera,mapSize}=shadow
  return .1*Math.tan(18*Math.PI/180)*mapSize.x/(camera.right-camera.left)
}

const shadowChunk='#include <shadowmap_pars_fragment>'
const softKey=/* glsl */`
#if defined(USE_SHADOWMAP) && defined(SHADOWMAP_TYPE_PCF_SOFT) && !defined(USE_REVERSED_DEPTH_BUFFER)
float studioVisibility(sampler2D depths,vec2 size,float strength,float bias,float radius,vec4 lightSpace){
  if(radius<=1.)return getShadow(depths,size,strength,bias,radius,lightSpace);
  vec3 uvz=lightSpace.xyz/lightSpace.w;
  vec3 dx=dFdx(uvz),dy=dFdy(uvz);
  if(any(lessThan(uvz,vec3(0.)))||any(greaterThan(uvz,vec3(1.))))return 1.;
  // Fit the receiver's own tangent plane in light space so an inclined
  // fold doesn't appear to cast a distant shadow onto itself.
  float det=dx.x*dy.y-dy.x*dx.y;
  vec2 slope=vec2(dx.z*dy.y-dy.z*dx.y,dx.x*dy.z-dy.x*dx.z);
  slope=clamp(slope*sign(det)/max(abs(det),1.e-12),vec2(-.48),vec2(.48));
  uvz.z+=bias;
  vec2 unit=1./size;
  const mat2 turn=mat2(-.737369,.675490,-.675490,-.737369);
  // Stable, interleaved sample directions. The projected disk grows
  // with distance to the mean blocker in the key's 0.1–10 m depth range.
  float a=6.2831853*fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
  vec2 dir=vec2(cos(a),sin(a));
  vec2 blockers=vec2(0.);
  for(int i=0;i<14;i++){
    float t=float(i)/13.;
    vec2 d=dir*unit*(1.8*radius*t*t);
    float z=unpackRGBAToDepth(texture2D(depths,uvz.xy+d));
    float gap=uvz.z+dot(slope,d)-z;
    // Nearby contact shadows should not spread sideways across a gap.
    float weight=smoothstep(.00005,.00032,gap)*smoothstep(.3,1.,gap*99./max(.01,1.8*t*t));
    blockers+=vec2(gap,1.)*weight;
    dir=turn*dir;
  }
  if(blockers.y<.01)return getShadow(depths,size,strength,0.,1.,vec4(uvz,1.));
  float spread=min(2.2,99.*blockers.x/blockers.y)*radius;
  if(spread<1.45)return getShadow(depths,size,strength,0.,1.,vec4(uvz,1.));
  float visible=0.;
  for(int i=0;i<32;i++){
    vec2 d=dir*unit*spread*sqrt((float(i)+.5)/32.);
    visible+=texture2DCompare(depths,uvz.xy+d,uvz.z+dot(slope,d));
    dir=turn*dir;
  }
  return mix(1.,visible/32.,strength);
}
#define getShadow studioVisibility
#endif
`

// Only the garment and skin receivers need the large source. Preserve
// Three's shared shader chunks and unrelated scenes in the same page.
export function receiveSoftbox(shader){
  shader.fragmentShader=shader.fragmentShader.replace(shadowChunk,shadowChunk+'\n'+softKey)
}
