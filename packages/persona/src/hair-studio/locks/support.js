import {cell,origin,size} from '../contact.js'

export const [supportWidth,supportHeight]=size
export const supportBytes=supportWidth*supportHeight*4
const scale=64,bias=32768,clearance=.8,passes=3,maxStep=6
export const chordLength=.026
const chordMargin=.3,chordLimit=.012,chordSlope=.55,chordBlend=.0005
const [ox,oy,oz]=origin
const {min,max,round}=Math

// Two ordered depth bounds per raster column. 1/64 cell = 93.75 microns,
// big-endian RG and BA. The reversed pair (65535,0) denotes empty space.
// Retain seam vertices from the solver and extend steep shoulders by a cell
// so chords spanning two projected points do not cut across a raised edge.
// The depth penalties taper this extension, leaving flat areas unchanged.
export function packSupport(near,far,target=new Uint8Array(supportBytes),offset=0){
  if(offset<0||offset+supportBytes>target.length)throw Error('Invalid hair support destination')
  const w=supportWidth
  for(let y=0,i=0,j=offset;y<supportHeight;y++){
    const above=y>0?-w:0,below=y<supportHeight-1?w:0
    for(let x=0;x<w;x++,i++,j+=4){
      const l=x>0?i-1:i,r=x<w-1?i+1:i
      const n=min(near[i],min(near[l],near[r],near[i+above],near[i+below])+.125,
        min(near[l+above],near[l+below],near[r+above],near[r+below])+.4375)
      const f=max(far[i],max(far[l],far[r],far[i+above],far[i+below])-.125,
        max(far[l+above],far[l+below],far[r+above],far[r+below])-.4375)
      const a=max(0,min(65535,round(n*scale)+bias))
      const b=max(0,min(65535,round(f*scale)+bias))
      target[j]=a>>8;target[j+1]=a
      target[j+2]=b>>8;target[j+3]=b
    }
  }
  return target
}

// The four corner depths form a bilinear signed gap. Blend surfaces in Z
// before limiting their range. Clamp first at a changing silhouette so a
// missing endpoint cannot pull a moving shoulder out to infinity.
export const supportGLSL=`
uniform bool checkSupport;
uniform highp sampler2D supportA,supportB;
uniform float supportMix;
vec2 supportDepth(sampler2D sheet,ivec2 uv,float z){
  vec4 q=texelFetch(sheet,uv,0)*255.;
  return (q.rb*256.+q.ga-${bias}.)/${scale}.-z;
}
vec2 supportBounds(ivec2 uv,float z){
  vec2 a=supportDepth(supportA,uv,z);
  if(supportMix<=0.)return a;
  vec2 b=supportDepth(supportB,uv,z);
  if(supportMix>=1.)return b;
  if(a.x>a.y||b.x>b.y){
    a=clamp(a,-1.,1.);
    b=clamp(b,-1.,1.);
  }
  return mix(a,b,supportMix);
}
vec4 supportSample(vec3 p){
  ivec2 uv=ivec2(p.xy);
  vec2 a=supportBounds(uv,p.z);
  vec2 b=supportBounds(uv+ivec2(1,0),p.z);
  vec2 c=supportBounds(uv+ivec2(0,1),p.z);
  vec2 e=supportBounds(uv+ivec2(1),p.z);
  vec4 lo=vec4(a.x,b.x,c.x,e.x);
  vec4 hi=-vec4(a.y,b.y,c.y,e.y);
  vec4 r=max(lo,hi);
  vec4 side=step(lo,hi)*2.-1.;
  vec4 d=clamp(r,-1.,1.);
  if(all(lessThan(r,vec4(0.))))d=r;
  else side*=1.-step(vec4(1.),abs(r));
  vec2 f=fract(p.xy);
  vec4 w=vec4(1.-f.x,f.x,1.-f.x,f.x)*vec4(1.-f.y,1.-f.y,f.y,f.y);
  return vec4(mix(d.y-d.x,d.w-d.z,f.y),mix(d.z-d.x,d.w-d.y,f.x),dot(side,w),dot(d,w));
}
vec3 drapeSupport(vec3 p,float margin,float limit){
  if(p.y>1.53)return p;
  for(int pass=0;pass<${passes};pass++){
    vec3 q=(p-vec3(${origin.join(',')}))/${cell};
    if(any(lessThan(q,vec3(1.)))||any(greaterThanEqual(q,vec3(${size.map(n=>n-2+'.').join(',')}))))break;
    vec4 s=supportSample(q);
    if(s.w>=margin)break;
    float stepSize=min(limit,(margin-s.w)/max(.75,length(s.xyz)));
    p+=unitOr(s.xyz,vec3(0,1,0))*(stepSize*${cell});
  }
  return p;
}
vec3 drapeMoving(vec3 p){
  return drapeSupport(p,${clearance},${maxStep}.);
}
`

// A long span can cut through a fold even when both endpoints are clear.
// Grow an extra row from the second endpoint, leaving it degenerate when
// no correction is needed. Neither the 24 fitted points nor their IDs move.
export function spanProjection({length=chordLength,margin=chordMargin,limit=chordLimit,slope=chordSlope}={}){
  return `
vec3 drapeSpan(vec3 a,vec3 b,out float weight){
  weight=0.;
  float lengthExcess=length(b-a)-${length};
  if(lengthExcess<=0.)return b;
  vec3 m=.5*(a+b);
  vec3 shift=drapeSupport(m,${margin},2.)-m;
  float d=length(shift);
  if(d<1.e-7)return b;
  float offset=min(d,min(${limit},${slope}*lengthExcess));
  weight=smoothstep(0.,${chordBlend},offset);
  return mix(b,m,weight)+shift*(offset/d);
}
`
}
export const spanGLSL=spanProjection()

// CPU mirror for pose diagnostics. p is in the same head-local frame as the
// shader. Only shader code runs per follower during playback.
function sample(a,b,mix,x,y,z){
  const i=Math.floor(x),j=Math.floor(y),u=x-i,v=y-j
  const d=[],side=[]
  let inside=true
  for(let corner=0;corner<4;corner++){
    const k=((i+(corner&1))+(j+(corner>>1))*supportWidth)*4
    let lo=(a[k]*256+a[k+1]-bias)/scale-z,hi=z-(a[k+2]*256+a[k+3]-bias)/scale
    if(mix>0){
      let l=(b[k]*256+b[k+1]-bias)/scale-z,h=z-(b[k+2]*256+b[k+3]-bias)/scale
      if(mix<1&&(lo>-hi||l>-h)){
        lo=max(-1,min(1,lo));hi=max(-1,min(1,hi))
        l=max(-1,min(1,l));h=max(-1,min(1,h))
      }
      lo+=(l-lo)*mix;hi+=(h-hi)*mix
    }
    d[corner]=max(lo,hi)
    side[corner]=hi>=lo?1:-1
    if(d[corner]>=0)inside=false
  }
  if(!inside)for(let k=0;k<4;k++){
    if(Math.abs(d[k])>=1)side[k]=0
    d[k]=max(-1,min(1,d[k]))
  }
  const interpolate=r=>(1-v)*((1-u)*r[0]+u*r[1])+v*((1-u)*r[2]+u*r[3])
  return [(1-v)*(d[1]-d[0])+v*(d[3]-d[2]),(1-u)*(d[2]-d[0])+u*(d[3]-d[1]),
    interpolate(side),interpolate(d)]
}
function project(p,offset,a,b,mix,margin,limit){
  if(p[offset+1]>1.53)return false
  let moved=false
  for(let pass=0;pass<passes;pass++){
    const x=(p[offset]-ox)/cell,y=(p[offset+1]-oy)/cell,z=(p[offset+2]-oz)/cell
    if(x<1||x>=size[0]-2||y<1||y>=size[1]-2||z<1||z>=size[2]-2)break
    const s=sample(a,b,mix,x,y,z)
    if(s[3]>=margin)break
    const g=Math.sqrt(s[0]*s[0]+s[1]*s[1]+s[2]*s[2])
    const step=cell*min(limit,(margin-s[3])/max(.75,g))
    if(g>1e-7)for(let k=0;k<3;k++)p[offset+k]+=s[k]*step/g
    else p[offset+1]+=step
    moved=true
  }
  return moved
}

export function projectSupport(p,offset,a,b=a,mix=0){
  return project(p,offset,a,b,mix,clearance,maxStep)
}

// Diagnostic mirror of drapeSpan. A zero return means the extra row is
// coincident with the existing endpoint and the span remains unchanged.
export function projectSpan(out,start,end,a,b=a,mix=0,profile){
  const excess=Math.hypot(end[0]-start[0],end[1]-start[1],end[2]-start[2])-(profile?.length??chordLength)
  if(excess<=0){out.set(end);return 0}
  const m=[(start[0]+end[0])*.5,(start[1]+end[1])*.5,(start[2]+end[2])*.5]
  out.set(m)
  if(!project(out,0,a,b,mix,profile?.margin??chordMargin,2)){out.set(end);return 0}
  const d=Math.hypot(out[0]-m[0],out[1]-m[1],out[2]-m[2])
  if(d<1e-7){out.set(end);return 0}
  const offset=min(d,profile?.limit??chordLimit,(profile?.slope??chordSlope)*excess)
  const t=min(1,offset/chordBlend),weight=t*t*(3-2*t)
  for(let i=0;i<3;i++)out[i]=end[i]+(m[i]-end[i])*weight+(out[i]-m[i])*(offset/d)
  return weight
}
