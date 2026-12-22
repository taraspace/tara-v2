import {Matrix4,Quaternion} from 'three'
import {N} from '../curves.js'
import {transportFrames} from './frames.js'
import {followCurlAxes,maxFan} from './friction.js'

const {abs,ceil,fround,max,min,round}=Math
const limit=4096,maxSamples=limit*limit/2,maxSlip=.45

function validClip({keys,fps,loop,clipName}){
  return Number.isInteger(keys)&&keys>=1&&keys<=maxSamples&&
    Number.isFinite(fps)&&fps>0&&fps<=1000&&typeof loop==='boolean'&&
    typeof clipName==='string'&&clipName.length>0
}
function validBounds(origin,step){
  if(!Array.isArray(origin)||!Array.isArray(step)||origin.length!==3||step.length!==3)return false
  for(let i=0;i<3;i++){
    const a=origin[i],b=step[i]
    if(!Number.isFinite(a)||!Number.isFinite(b)||!(fround(b)>0)||
      !Number.isFinite(fround(fround(a)+fround(fround(b)*65535))))return false
  }
  return true
}

// Reproduce render.js framePalette before quantization. Shear is cumulative
// along a lock, so a stationary center alone isn't proof a station is fixed.
function evaluate(rest){
  const count=rest.centers.length/3
  const centers=new Float32Array(3*count),twist=new Float32Array(count),width=new Uint16Array(count)
  let frame
  return (delta,fan)=>{
    for(let s=0,i=0,k=0;s<count;s++,i+=3,k+=4){
      centers[i]=rest.centers[i]+delta[k]
      centers[i+1]=rest.centers[i+1]+delta[k+1]
      centers[i+2]=rest.centers[i+2]+delta[k+2]
      twist[s]=delta[k+3]
      if(!Number.isFinite(centers[i]+centers[i+1]+centers[i+2]+twist[s]))throw Error('Invalid portrait motion')
    }
    followCurlAxes(rest,centers)
    frame=transportFrames(rest,centers,frame,twist)
    const {normals:n,tangents:t}=frame
    let slip=0
    for(let s=0,i=0;s<count;s++,i+=3){
      const kind=rest.kinds[(s/N)|0]
      if(s%N===0)slip=0
      else if(kind!=='curl'&&kind!=='braid'){
        let turn=0
        for(let d=i;d<i+3;d++)turn+=(t[d]-t[d-3])*(n[d]+n[d-3])-
          (rest.tangents[d]-rest.tangents[d-3])*(rest.normals[d]+rest.normals[d-3])
        slip=max(-maxSlip,min(maxSlip,.96*slip+.5*turn))
      }
      // Bias 128 puts zero shear exactly on a code. Code 0 is reserved.
      width[s]=((128+round(slip*127/maxSlip))<<8)|(fan?.[s]??0)
    }
    return {centers,n,t,b:frame.binormals,width}
  }
}

// Pose samples are pairs of RGBA16UI texels: center xyz + width word,
// followed by a unit quaternion xyzw. The R32UI index is 24 x locks.
// Fixed samples precede the first key. Moving samples are key-major so
// neighboring hair vertices read neighboring texels even on long clips.
export function bakePortraitPose(frames,{motion,fan,fps=30,loop=false,clipName='Baked swing'}={}){
  const count=frames?.centers?.length/3,locks=count/N,keys=motion?.length
  if(!Number.isInteger(locks)||locks<1||locks>limit||!Array.isArray(frames.kinds)||frames.kinds.length!==locks)
    throw Error('Invalid portrait lock count')
  for(const kind of frames.kinds)if(typeof kind!=='string'||!kind)throw Error('Invalid portrait lock kind')
  for(const name of ['centers','tangents','normals','binormals','twist','axes']){
    const a=frames[name]
    if(name==='axes'&&a===undefined&&!frames.kinds.includes('curl'))continue
    if(!(a instanceof Float32Array)||a.length!==count*(name==='twist'?1:3)||!a.every(Number.isFinite))
      throw Error('Invalid portrait frame '+name)
  }
  if(!Array.isArray(motion)||!validClip({keys,fps,loop,clipName})||
    fan!==undefined&&(!Array.isArray(fan)||fan.length!==keys))throw Error('Invalid portrait clip')
  for(let k=0;k<keys;k++){
    if(!(motion[k] instanceof Float32Array)||motion[k].length!==count*4||
      fan&&(!(fan[k] instanceof Uint8Array)||fan[k].length!==count))throw Error('Mismatched portrait motion')
  }

  // Two passes bound temporary memory to a pair of poses. The first
  // measures centers *after* curl-axis transport, including excursions
  // outside the fitted bounds. No uncompressed pose history is retained.
  const pose=evaluate(frames),first=evaluate(frames)(motion[0],fan?.[0])
  const origin=[Infinity,Infinity,Infinity],high=[-Infinity,-Infinity,-Infinity]
  const index=new Uint32Array(count)
  let stride=0
  for(let k=0;k<keys;k++){
    const {centers,n,t,b,width}=k?pose(motion[k],fan?.[k]):first
    for(let s=0,i=0;s<count;s++,i+=3){
      let changed=width[s]!==first.width[s]
      for(let d=0;d<3;d++){
        const j=i+d,x=centers[j]
        origin[d]=min(origin[d],x)
        high[d]=max(high[d],x)
        if(!index[s]&&(first.centers[j]!==x||first.t[j]!==t[j]||first.n[j]!==n[j]||first.b[j]!==b[j]))
          changed=true
      }
      if(changed&&!index[s]){
        index[s]=1
        if(count+(++stride)*(keys-1)>maxSamples)throw Error('Portrait animation exceeds 4096². Shorten the clip or lower its frame rate.')
      }
    }
  }
  const step=high.map((v,i)=>fround(max(1e-6,v-origin[i])/65535))
  if(!validBounds(origin,step))throw Error('Invalid portrait pose bounds')
  const fixed=count-stride,samples=fixed+stride*keys
  // Every complete row has 2,048 records. At most 32 KiB of padding
  // removes a texture-size query and integer divisions per vertex.
  const height=ceil(2*samples/limit),width=min(2*samples,limit)
  const data=new Uint16Array(width*height*4)
  let pin=0,free=fixed
  for(let s=0;s<count;s++)index[s]=index[s]?2*(free++)+1:2*(pin++)
  const matrix=new Matrix4(),q=new Quaternion()
  for(let k=0;k<(stride?keys:1);k++){
    const {centers,n,t,b,width:word}=k?pose(motion[k],fan?.[k]):first
    for(let s=0,i=0;s<count;s++,i+=3){
      const entry=index[s]
      if(k&&!(entry&1))continue
      const at=8*((entry>>>1)+k*stride)
      for(let d=0;d<3;d++)data[at+d]=min(65535,round((centers[i+d]-origin[d])/step[d]))
      data[at+3]=word[s]
      matrix.set(n[i],b[i],t[i],0,n[i+1],b[i+1],t[i+1],0,n[i+2],b[i+2],t[i+2],0,0,0,0,1)
      q.setFromRotationMatrix(matrix).normalize()
      data[at+4]=round((q.x+1)*32767.5)
      data[at+5]=round((q.y+1)*32767.5)
      data[at+6]=round((q.z+1)*32767.5)
      data[at+7]=round((q.w+1)*32767.5)
    }
  }
  return {data,index,width,height,origin,step,locks,stations:N,keys,fps,loop,clipName,fixed,stride,samples}
}

// Check untrusted metadata and both binary views before allocating textures.
// Canonical offsets rule out aliases and references into the padding row.
export function validatePortraitPose(pose){
  const {data,index,width,height,origin,step,locks,stations,keys,fixed,stride,samples}=pose??{}
  const count=locks*N
  if(!pose||!validClip(pose)||!validBounds(origin,step)||stations!==N||
    !Number.isInteger(locks)||locks<1||locks>limit||
    !Number.isInteger(fixed)||fixed<0||fixed>count||stride!==count-fixed||
    samples!==fixed+stride*keys||samples>maxSamples||
    height!==ceil(2*samples/limit)||width!==min(2*samples,limit)||
    !(index instanceof Uint32Array)||index.length!==count||
    !(data instanceof Uint16Array)||data.length!==width*height*4)throw Error('Invalid portrait pose layout')
  let pin=0,free=fixed
  for(let i=0;i<count;i++){
    const entry=index[i],expected=(entry&1)?2*(free++)+1:2*(pin++)
    if(entry!==expected)throw Error('Invalid portrait pose index')
  }
  if(pin!==fixed||free!==count)throw Error('Invalid portrait fixed station count')
  for(let i=0;i<8*samples;i+=8){
    const x=data[i+4]-32767.5,y=data[i+5]-32767.5,z=data[i+6]-32767.5,w=data[i+7]-32767.5
    if(data[i+3]<256||abs((x*x+y*y+z*z+w*w)/32767.5**2-1)>.0001)
      throw Error('Invalid portrait pose sample')
  }
  return true
}

// Set poseKey = elapsed seconds * fps. The last key is distinct, so the
// closing interval of a loop interpolates directly into the first key.
// Both clients use column vectors. HLSL applies the basis with mul(frame,v).
const glsl=`
uniform highp usampler2D poseIndex,poseData;
uniform highp vec3 poseOrigin,poseStep;
uniform highp float poseKey;
uniform highp int poseKeys,poseStride;
uniform bool poseLoop;
int poseEntry(int lock,int station){return int(texelFetch(poseIndex,ivec2(station,lock),0).r);}
uvec4 poseLoad(int x,int y){return texelFetch(poseData,ivec2(x,y),0);}
mat3 poseFrame(vec3 n,vec3 b,vec3 t){return mat3(n,b,t);}
`
const hlsl=`
Texture2D<uint> poseIndex;
Texture2D<uint4> poseData;
float3 poseOrigin,poseStep;
float poseKey;
int poseKeys,poseStride;
bool poseLoop;
int poseEntry(int lock,int station){return int(poseIndex.Load(int3(station,lock,0)));}
uint4 poseLoad(int x,int y){return poseData.Load(int3(x,y,0));}
float3x3 poseFrame(float3 n,float3 b,float3 t){return transpose(float3x3(n,b,t));}
`
const sample=`
void poseRead(int at,out vec3 p,out vec4 q,out vec2 shear){
  int x=2*(at&2047),y=at>>11;
  uvec4 a=poseLoad(x,y);
  p=poseOrigin+vec3(a.xyz)*poseStep;
  q=normalize(vec4(poseLoad(x+1,y))*(2.0/65535.0)-1.0);
  shear=vec2(float(a.w&255u)*(${maxFan}/255.0),(float(a.w>>8u)-128.0)*(${maxSlip}/127.0));
}
void samplePose(int lock,int station,out vec3 p,out mat3 frame,out vec3 widthAxis){
  int entry=poseEntry(lock,station);
  int base=entry>>1,stepKey=(entry&1)*poseStride;
  float count=float(poseKeys);
  float at=poseLoop?poseKey-count*floor(poseKey/count):clamp(poseKey,0.0,count-1.0);
  int key=min(int(at),poseKeys-1);
  float f=at-float(key);
  vec4 q;
  vec2 shear;
  poseRead(base+stepKey*key,p,q,shear);
  if(stepKey!=0&&f>0.0){
    vec3 p1;
    vec4 q1;
    vec2 s1;
    int nextKey=key+1==poseKeys?0:key+1;
    poseRead(base+stepKey*nextKey,p1,q1,s1);
    p=mix(p,p1,f);
    q=normalize(mix(q,dot(q,q1)<0.0?-q1:q1,f));
    shear=mix(shear,s1,f);
  }
  vec3 n=vec3(1.0-2.0*(q.y*q.y+q.z*q.z),2.0*(q.x*q.y+q.z*q.w),2.0*(q.x*q.z-q.y*q.w));
  vec3 b=vec3(2.0*(q.x*q.y-q.z*q.w),1.0-2.0*(q.x*q.x+q.z*q.z),2.0*(q.y*q.z+q.x*q.w));
  vec3 t=cross(n,b);
  frame=poseFrame(n,b,t);
  widthAxis=n*(1.0+shear.x)+t*shear.y;
}
`

// Engine option for dense shots. Expand the compact pose once per unique
// animation time. All color and shadow passes then share the same 3 texels
// per station as the editor. WebGL2 uses direct sampling without compute.
const usage=`
// Default: include in a vertex shader and call samplePose directly.
// UHP_WRITE_PALETTE: compile as a compute shader with entry point main.
// Dispatch (1, ceil(locks/4), 1) to a 72 x locks RGBA32F texture.
// Barrier from compute writes to vertex reads before drawing.
// UHP_READ_PALETTE: include in a vertex shader and call samplePose as usual.
#ifdef UHP_READ_PALETTE
`
const readGLSL=`
uniform highp sampler2D hairPalette;
void samplePose(int lock,int station,out vec3 p,out mat3 frame,out vec3 widthAxis){
  ivec2 pos=ivec2(3*station,lock);
  vec4 w=texelFetch(hairPalette,pos,0);
  vec4 b=texelFetch(hairPalette,pos+ivec2(1,0),0);
  vec4 t=texelFetch(hairPalette,pos+ivec2(2,0),0);
  p=vec3(w.w,b.w,t.w);
  widthAxis=w.xyz;
  frame=mat3(cross(b.xyz,t.xyz),b.xyz,t.xyz);
}
#else
`
const writeGLSL=`
#ifdef UHP_WRITE_PALETTE
layout(local_size_x=24,local_size_y=4) in;
layout(rgba32f,binding=0) writeonly uniform highp image2D hairPalette;
void main(){
  ivec2 pos=ivec2(gl_GlobalInvocationID.xy);
  if(pos.y>=textureSize(poseIndex,0).y)return;
  vec3 p,w;
  mat3 frame;
  samplePose(pos.y,pos.x,p,frame,w);
  pos.x*=3;
  imageStore(hairPalette,pos,vec4(w,p.x));
  imageStore(hairPalette,pos+ivec2(1,0),vec4(frame[1],p.y));
  imageStore(hairPalette,pos+ivec2(2,0),vec4(frame[2],p.z));
}
#endif
#endif
`
const readHLSL=`
Texture2D<float4> hairPalette;
void samplePose(int lock,int station,out float3 p,out float3x3 frame,out float3 widthAxis){
  int3 pos=int3(3*station,lock,0);
  float4 w=hairPalette.Load(pos);
  float4 b=hairPalette.Load(pos+int3(1,0,0));
  float4 t=hairPalette.Load(pos+int3(2,0,0));
  p=float3(w.w,b.w,t.w);
  widthAxis=w.xyz;
  frame=transpose(float3x3(cross(b.xyz,t.xyz),b.xyz,t.xyz));
}
#else
`
const writeHLSL=`
#ifdef UHP_WRITE_PALETTE
RWTexture2D<float4> hairPalette;
[numthreads(24,4,1)]
void main(uint3 id:SV_DispatchThreadID){
  uint width,height;
  poseIndex.GetDimensions(width,height);
  if(id.y>=height)return;
  float3 p,w;
  float3x3 frame;
  samplePose(int(id.y),int(id.x),p,frame,w);
  uint2 pos=uint2(id.x*3,id.y);
  hairPalette[pos]=float4(w,p.x);
  hairPalette[pos+uint2(1,0)]=float4(mul(frame,float3(0,1,0)),p.y);
  hairPalette[pos+uint2(2,0)]=float4(mul(frame,float3(0,0,1)),p.z);
}
#endif
#endif
`
export const portraitDirectGLSL=glsl+sample
export const portraitPoseGLSL=usage+readGLSL+portraitDirectGLSL+writeGLSL
export const portraitPoseHLSL=usage+readHLSL+hlsl+sample.replaceAll('uvec4','uint4').replaceAll('vec','float')
  .replaceAll('mat3','float3x3').replaceAll('mix(','lerp(')+writeHLSL
