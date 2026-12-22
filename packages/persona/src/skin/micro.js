import * as T from 'three'

// Share a single texture between a figure and its comparison. Drop the last
// GPU handle and backing array when the final material is disposed.
let owners=0,pending
async function load(){
  const response=await fetch((import.meta.env?.BASE_URL||'./')+'studio/micro-normal.bin')
  const bytes=new Uint8Array(await response.arrayBuffer())
  if(!response.ok||bytes.length!==1024*1024*4)throw Error('Invalid baked skin micro-normal map')
  const tex=new T.DataTexture(bytes,1024,1024,T.RGBAFormat)
  tex.name='Pore slopes • cavity • second moment'
  tex.wrapS=tex.wrapT=T.RepeatWrapping
  tex.generateMipmaps=true
  tex.magFilter=T.LinearFilter
  tex.minFilter=T.LinearMipmapLinearFilter
  tex.anisotropy=4
  tex.needsUpdate=true
  return tex
}
export async function acquireMicro(){
  pending??=load().catch(e=>{pending=null;throw e})
  const tex=await pending
  owners++
  let released=false
  return {texture:tex,release(){
    if(released)return
    released=true
    if(--owners===0){pending=null;tex.dispose()}
  }}
}

// Linear slopes, not RGB colors. Reorient each projection in the common
// rest frame, then apply the gradient in the deformed surface frame.
export const microGLSL=`
uniform sampler2D skinMicro;
struct MicroSample {vec3 slope;float cavity;float variance;float fade;};
MicroSample skinNormals(vec3 p,float scale,float amount){
  vec3 dx=dFdx(p),dy=dFdy(p);
  float footprint=max(length(dx),length(dy))/scale;
  float fade=1.-smoothstep(.00038,.0012,footprint);
  MicroSample m;
  m.slope=vec3(0.);
  m.cavity=0.;
  m.variance=.00865*amount*amount;
  m.fade=fade;
  // At full-body distances preserve the footprint-averaged roughness and
  // skip all three fetches. The transition depends on resolution and zoom.
  if(fade<=0.||amount<=0.)return m;
  vec3 w=abs(cross(dx,dy));
  w/=max(1.e-16,max(w.x,max(w.y,w.z)));
  w*=w;w*=w;
  w/=max(1.e-6,w.x+w.y+w.z);
  float frequency=1./(.0512*scale);
  vec3 uv=p*frequency;
  dx*=frequency;dy*=frequency;
  vec4 a=textureGrad(skinMicro,uv.zy+.321,dx.zy,dy.zy);
  vec4 b=textureGrad(skinMicro,uv.xz-.084,dx.xz,dy.xz);
  vec4 c=textureGrad(skinMicro,uv.xy,dx.xy,dy.xy);
  vec2 bias=vec2(128./255.);
  vec3 slope=vec3(0.,a.g-bias.y,a.r-bias.x)*w.x
            +vec3(b.r-bias.x,0.,b.g-bias.y)*w.y
            +vec3(c.rg-bias,0.)*w.z;
  vec2 moments=a.ba*w.x+b.ba*w.y+c.ba*w.z;
  float variance=max(0.,.25*moments.y-dot(slope,slope));
  m.slope=slope*(amount*fade);
  m.cavity=(moments.x-.12783)*fade*amount;
  m.variance=mix(.00865,variance,fade)*amount*amount;
  return m;
}`
