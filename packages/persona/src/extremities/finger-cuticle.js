import {handColorGLSL} from './hand-color.js'

// Both material groups share the same skin-to-enamel response. In the
// narrow fold the diffuse return averages normals along the growth axis,
// unlike the sharp reflection on the surface of the plate.
const incident=handColorGLSL+`
varying vec4 vFold;
varying vec3 vGrowth;
float foldWeight=0.;
void cuticleDirect(IncidentLight lamp,vec3 P,vec3 N,vec3 V,vec3 coat,
                   PhysicalMaterial M,inout ReflectedLight reflected){
  RE_Direct(lamp,P,N,V,coat,M,reflected);
  if(foldWeight<=0.)return;
  vec3 support=normalize(N-.53*vGrowth*dot(N,vGrowth));
  vec3 wrap=vec3(.30,.23,.25);
  vec3 diffuse=max(vec3(0.),dot(support,lamp.direction)+wrap)/((1.+wrap)*(1.+wrap));
  reflected.directDiffuse+=foldWeight*(diffuse-saturate(dot(N,lamp.direction)))
                          *lamp.color*RECIPROCAL_PI*M.diffuseColor;
}
#undef RE_Direct
#define RE_Direct cuticleDirect
`

// Use two directions from the shared, mipmapped relief in millimetres.
// Small local changes in hydration affect roughness, blood return and the
// boundary of the thin translucent lip, independent of pose or camera.
const surface=`
#ifdef LIVING_CUTICLE
  foldWeight=1.;
#else
  foldWeight=smoothstep(.025,.30,vFold.z);
  #ifdef USE_CLEARCOAT
    material.clearcoat*=1.-foldWeight;
    material.clearcoatRoughness=mix(material.clearcoatRoughness,min(.54+geometryRoughness,1.),foldWeight);
  #endif
  material.roughness=mix(material.roughness,min(.54+geometryRoughness,1.),foldWeight);
#endif
float foldSkin=smoothstep(0.,.41,vFold.z);
float grain=texture2D(foldGrain,mat2(.14,.05,-.05,.14)*vFold.xy).g;
float fleck=texture2D(foldGrain,mat2(.15,-.32,.32,.15)*vFold.xy).g;
float variation=clamp(9.*(grain+.68*fleck-1.68*.855),-1.,1.);
float lip=vFold.w+.155*variation;
float ridge=1.-smoothstep(.035,.47,abs(lip-.49));
float side=smoothstep(.67,3.85,abs(vFold.x));
float warmth=.29*side-.21*ridge+.15*variation+.075;
float cool=.19*ridge-.05*side;
vec3 tint=handBlood*warmth+handUndertone*cool+.20*variation+.061*ridge;
material.diffuseColor*=exp(foldSkin*(tint-vec3(.204,.234,.232)));
material.roughness=clamp(material.roughness+.11*foldSkin*variation,.0525,1.);
#ifdef LIVING_CUTICLE
  // Keep the groove seated and let the outer bank reveal the actual skin
  // beneath it. The exposed side remains opaque at grazing angles.
  float facing=smoothstep(.015,.51,dot(normal,normalize(vViewPosition)));
  float thin=smoothstep(.45,.94,vFold.z)*(.28+.72*smoothstep(.33,.88,lip));
  diffuseColor.a*=1.-.96*thin*facing;
#endif
`

export function cuticleShader(shader,texture){
  if(texture)shader.uniforms.foldGrain={value:texture}
  const grain=texture?'#define LIVING_CUTICLE\nuniform sampler2D foldGrain;':'#define foldGrain roughnessMap'
  shader.vertexShader=`attribute vec2 nailFold;
    varying vec4 vFold;
    varying vec3 vGrowth;
  `+shader.vertexShader.replace('void main() {',`void main() {
    vFold=vec4((uv-.5)*24.,nailFold);
    vGrowth=normalize(normalMatrix*vec3(0.,1.,0.));`)
  const lighting='#include <lights_physical_fragment>'
  shader.fragmentShader=shader.fragmentShader
    .replace('void main() {',grain+'\n'+incident+'\nvoid main() {')
    .replace(lighting,lighting+'\n'+surface)
}
