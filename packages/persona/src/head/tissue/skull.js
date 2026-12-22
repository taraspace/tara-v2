// Registration of the BodyParts3D atlas to the neutral head, in cage mm.
// +x = subject left, +y superior, +z anterior. The pooled adult landmarks
// from the 2023 T-table (doi:10.1007/s00414-023-03087-x, Table 3) are priors,
// not measurements of this person. Interpolation and guards are model choices.
import {skullAtlas,skullLandmarks as marks} from './atlas/index.js'
import {Triangle,Vector3} from 'three'
import {HEAD,LEFT,RIGHT,LIDS} from '../archive.js'

let sourceAtlas
const glabella=5.5,nasion=6,supra=7,infra=6.5,zygion=7.5
const clamp=(x,lo,hi)=>Math.max(lo,Math.min(hi,x))
const mean=(l,r)=>(l+r)/2

// Piecewise affine landmark map with positive diagonal derivatives. Preserve
// the atlas eye sockets and the part boundaries shared between bones.
function fit(rest){
  const coord=(i,k)=>rest[3*i+k]*1000-(k===1?1600:0)
  const mid=(i,j,k)=>mean(coord(i,k),coord(j,k))
  const spread=(i,j)=>(coord(i,0)-coord(j,0))*.5
  const x0=mid(9921,15919,0)
  const xEye=mean(spread(5003,1932),spread(22907,19894))
  const eye=mean(marks.leftEye[0],-marks.rightEye[0])
  const zy=mean(marks.leftZygion[0],-marks.rightZygion[0])
  const inner=clamp(xEye/eye,.85,1.18)
  const outer=clamp((spread(9921,15919)-zygion-inner*eye)/(zy-eye),.76,1.2)
  const top=mean(marks.leftOrbitalSuperior[1],marks.rightOrbitalSuperior[1])
  const bottom=mean(marks.leftOrbitalInferior[1],marks.rightOrbitalInferior[1])
  // Landmarks sit on the brow ridge and cheek side of the orbital lip.
  // Give the tangential lip 1.5 mm of overlap on either side to avoid
  // matching one side to the far wall of a slightly asymmetric socket.
  const yTop=mid(5003,1932,1)-1.5,yBottom=mid(22907,19894,1)+1.5
  const sy=clamp((yTop-yBottom)/(top-bottom),.6,1.1)
  const syForehead=clamp((coord(2949,1)-yTop)/37,.8,1.14)
  const sz=mean(inner,outer)
  const z0=mean(
    mean(coord(16044,2)-glabella-sz*marks.glabella[2],coord(15850,2)-nasion-sz*marks.nasion[2]),
    mean(mid(5003,1932,2)-supra-sz*mean(marks.leftOrbitalSuperior[2],marks.rightOrbitalSuperior[2]),
      mid(22907,19894,2)-infra-sz*mean(marks.leftOrbitalInferior[2],marks.rightOrbitalInferior[2])))
  const y0=yTop-top*sy
  function point(x,y,z){
    const u=clamp(x,-eye,eye)
    return [x0+inner*u+outer*(x-u),y0+y*sy+Math.max(0,y-top)*(syForehead-sy),z0+z*sz]
  }
  return {point,center:[x0,y0,z0-73]}
}

// Stereographic chart centered inside the skull. A shared radial warp can
// pull a prominent rim inward without collapsing its back surface onto the
// front surface or smearing tissue into an empty orbit.
const R=88,N=2*R+1
function project(x,y,z,center){
  x-=center[0];y-=center[1];z-=center[2]
  const r=Math.sqrt(x*x+y*y+z*z),scale=R/Math.max(.01,r+z)
  return [R+scale*x,R+scale*y,r]
}
function envelope(positions,triangles,center){
  const range=new Float32Array(N*N),chart=new Float32Array(positions.length)
  for(let i=0;i<positions.length;i+=3){
    const [u,v,r]=project(positions[i],positions[i+1],positions[i+2],center)
    chart[i]=u;chart[i+1]=v;chart[i+2]=r
    if(u<0||v<0||u>=N-1||v>=N-1||positions[i+2]<center[2]-1)continue
    const a=Math.round(u)+N*Math.round(v)
    range[a]=Math.max(range[a],r)
  }
  for(let i=0;i<triangles.length;i+=3){
    const a=3*triangles[i],b=3*triangles[i+1],c=3*triangles[i+2]
    if(a>=chart.length||b>=chart.length||c>=chart.length)continue
    if(Math.min(positions[a+2],positions[b+2],positions[c+2])<center[2]-12)continue
    const u=chart[a],v=chart[a+1],x=chart[b]-u,y=chart[b+1]-v,s=chart[c]-u,t=chart[c+1]-v
    const det=x*t-y*s
    if(Math.abs(det)<1e-8)continue
    const x0=Math.max(0,Math.ceil(u+Math.min(0,x,s))),x1=Math.min(N-1,u+Math.max(0,x,s))
    const y0=Math.max(0,Math.ceil(v+Math.min(0,y,t))),y1=Math.min(N-1,v+Math.max(0,y,t))
    for(let j=y0;j<=y1;j++)for(let k=x0;k<=x1;k++){
      const w=((k-u)*t-(j-v)*s)/det,h=((j-v)*x-(k-u)*y)/det
      if(w>=0&&h>=0&&w+h<=1){
        const d=(1-w-h)*chart[a+2]+w*chart[b+2]+h*chart[c+2]
        range[j*N+k]=Math.max(range[j*N+k],d)
      }
    }
  }
  return range
}

function registrationField(surface,bone,center,skin){
  // On the exterior envelope, solve a membrane-regularized radial offset
  // field with unilateral skin clearance. Decline deep cavity matches.
  const target=new Float32Array(N*N),upper=new Float32Array(N*N).fill(10)
  const delta=new Float32Array(N*N),weights=new Float32Array(N*N)
  for(let i=0;i<delta.length;i++){
    const s=surface[i],b=bone[i],gap=s-b
    if(!(s>40&&b>30&&gap<22))continue
    const u=(i%N-R)/R,v=(Math.floor(i/N)-R)/R
    const d=2*s/(1+u*u+v*v),x=Math.abs(u*d),y=v*d
    const orbit=clamp((x-8)/20,0,1),lower=clamp((3-y)/16,0,1)
    const forehead=glabella+(supra-glabella)*orbit
    const mid=nasion+(infra-nasion)*orbit
    const desired=forehead+(mid-forehead)*lower+clamp((-y-14)/24,0,1)*6
    const confidence=clamp((19-gap)/9,0,1)
    target[i]=clamp(gap-desired,-24,5)
    weights[i]=confidence
    upper[i]=Math.min(upper[i],gap-3.5)
  }
  // The outer skin envelope hides the medial canthus and alar recesses.
  // Force extra clearance for skin folds facing back toward the midface,
  // while keeping the nasal cavity and orbit out of the target fit.
  for(let i=0;i<skin.length;i+=3){
    const x=skin[i],y=skin[i+1],z=skin[i+2]
    if(Math.abs(x-center[0])>22||y<center[1]-44||y>center[1]+12||z<center[2]+58)continue
    const [u,v,r]=project(x,y,z,center)
    const start=Math.floor(u)+N*Math.floor(v)
    for(let j=start;j<=start+N;j+=N)for(let k=j;k<=j+1;k++){
      if(surface[k]>r+18||bone[k]<40)continue
      upper[k]=Math.min(upper[k],r-bone[k]-1)
    }
  }
  for(let pass=0;pass<28;pass++)for(let i=N+1;i<delta.length-N-1;i++){
    if(i%N===0||i%N===N-1)continue
    const sum=delta[i-1]+delta[i+1]+delta[i-N]+delta[i+N]
    delta[i]=Math.min(upper[i],(target[i]*weights[i]+3*sum)/(.11+weights[i]+12))
  }
  return (x,y,z)=>{
    const [u,v,r]=project(x,y,z,center)
    if(r<32||u<0||v<0||u>=N-1||v>=N-1)return [x,y,z]
    const a=Math.floor(u),b=Math.floor(v),k=b*N+a,f=u-a,g=v-b
    const dr=(1-g)*((1-f)*delta[k]+f*delta[k+1])+g*((1-f)*delta[k+N]+f*delta[k+N+1])
    const scale=clamp((r-32)/40,0,1)*dr/r
    return [x+scale*(x-center[0]),y+scale*(y-center[1]),z+scale*(z-center[2])]
  }
}

// Build a small XY index for front-facing skin-to-bone casts. The first
// hit is exact on the registered triangles. A ray through a sinus or orbit
// must never anchor a muscle to the posterior wall.
function caster(bones){
  const size=6,stride=36
  const index=Array.from({length:stride*stride},()=>[])
  const bucket=x=>Math.floor(x/size)+stride/2
  for(const {positions:p,triangles:t} of Object.values(bones))for(let i=0;i<t.length;i+=3){
    const a=t[i]*3,b=t[i+1]*3,c=t[i+2]*3
    const u=p[a],v=p[a+1],x=p[b]-u,y=p[b+1]-v,s=p[c]-u,h=p[c+1]-v,det=x*h-y*s
    if(Math.abs(det)<1e-8)continue
    const x0=Math.max(0,bucket(u+Math.min(0,x,s))),x1=Math.min(stride-1,bucket(u+Math.max(0,x,s)))
    const y0=Math.max(0,bucket(v+Math.min(0,y,h))),y1=Math.min(stride-1,bucket(v+Math.max(0,y,h)))
    const face=[u,v,h/det,-s/det,-y/det,x/det,p[a+2],p[b+2]-p[a+2],p[c+2]-p[a+2]]
    for(let j=y0;j<=y1;j++)for(let k=x0;k<=x1;k++)index[j*stride+k].push(face)
  }
  return (x,y,slope)=>{
    const i=bucket(x),j=bucket(y)
    if(i<0||j<0||i>=stride||j>=stride)return null
    let front=-Infinity
    for(const face of index[j*stride+i]){
      const dx=x-face[0],dy=y-face[1]
      const b=dx*face[2]+dy*face[3],c=dx*face[4]+dy*face[5]
      if(b<0||c<0||b+c>1)continue
      const z=face[6]+b*face[7]+c*face[8]
      if(z>front){
        front=z
        if(slope){
          slope[0]=face[2]*face[7]+face[4]*face[8]
          slope[1]=face[3]*face[7]+face[5]*face[8]
        }
      }
    }
    return front===-Infinity?null:front
  }
}

// The rendered globe is larger than the atlas eye on some stylized heads.
// Reserve its full neutral envelope. The narrower skin-only API used in
// inspection estimates the centre from the lids and both canthi instead.
function globe(rest,skin,first,end,ids){
  if(rest.length<3*end){
    const [outside,inside,upper,lower]=ids
    return {x:mean(skin[3*outside],skin[3*inside]),y:mean(skin[3*upper+1],skin[3*lower+1])+1.8,
      z:mean(skin[3*upper+2],skin[3*lower+2])-14,r:14.5,estimated:true}
  }
  const [x,y,z]=[0,1,2].map(k=>{
    let min=Infinity,max=-Infinity
    for(let i=3*first+k;i<3*end;i+=3){
      min=Math.min(min,rest[i]);max=Math.max(max,rest[i])
    }
    return mean(min,max)*1000-(k===1?1600:0)
  })
  let r=0
  for(let i=3*first;i<3*end;i+=3)
    r=Math.max(r,Math.hypot(rest[i]*1000-x,rest[i+1]*1000-1600-y,rest[i+2]*1000-z))
  return {x,y,z,r,estimated:false}
}
function socket(p,i,eye){
  const x=p[i]-eye.x,y=p[i+1]-eye.y,z=p[i+2]-eye.z
  const d=Math.sqrt(x*x+y*y+z*z)
  if(d>=28||d<1e-3)return
  // Smooth maximum between bone radius and globe support with a margin
  // for chords of the triangulated orbital wall. Taper away from the orbit.
  const gap=eye.r+1.35-d
  const k=.5*(gap+Math.sqrt(gap*gap+12))*clamp((28-d)/8,0,1)/d
  p[i]+=k*x;p[i+1]+=k*y;p[i+2]+=k*z
}

// The chord of a coarse orbital triangle can still graze a moving globe
// even when all three corners clear it. Check the whole triangle. Share any
// correction as a smooth radial dilation across all bones at that socket.
function clearChords(bones,eye){
  const center=new Vector3(eye.x,eye.y,eye.z),nearest=new Vector3(),tri=new Triangle()
  const limit=eye.r+.4
  let distance=limit
  for(const {positions:p,triangles:t} of Object.values(bones)){
    for(let i=0;i<t.length;i+=3){
      const a=t[i]*3,b=t[i+1]*3,c=t[i+2]*3
      if(Math.min(p[a],p[b],p[c])>eye.x+limit||Math.max(p[a],p[b],p[c])<eye.x-limit||
         Math.min(p[a+1],p[b+1],p[c+1])>eye.y+limit||Math.max(p[a+1],p[b+1],p[c+1])<eye.y-limit||
         Math.min(p[a+2],p[b+2],p[c+2])>eye.z+limit||Math.max(p[a+2],p[b+2],p[c+2])<eye.z-limit)continue
      tri.a.fromArray(p,a);tri.b.fromArray(p,b);tri.c.fromArray(p,c)
      tri.closestPointToPoint(center,nearest)
      distance=Math.min(distance,nearest.distanceTo(center))
    }
  }
  if(distance>=limit)return
  const scale=Math.min(.14,limit/Math.max(1,distance)-1)
  for(const {positions:p} of Object.values(bones))for(let i=0;i<p.length;i+=3){
    const x=p[i]-eye.x,y=p[i+1]-eye.y,z=p[i+2]-eye.z
    const k=scale*clamp((28-Math.sqrt(x*x+y*y+z*z))/8,0,1)
    p[i]+=k*x;p[i+1]+=k*y;p[i+2]+=k*z
  }
}

export function registerSkull(rest,triangles=[]){
  const {point,center}=fit(rest)
  const skin=new Float32Array(HEAD*3)
  for(let i=0;i<skin.length;i++)skin[i]=rest[i]*1000-(i%3===1?1600:0)
  const surface=envelope(skin,triangles,center)
  const tops=new Float32Array(N*N),bones={}
  for(const [name,{positions:source,triangles:faces}] of Object.entries(sourceAtlas??=skullAtlas())){
    const positions=new Float32Array(source.length)
    for(let i=0;i<positions.length;i+=3)positions.set(point(source[i],source[i+1],source[i+2]),i)
    const range=envelope(positions,faces,center)
    for(let i=0;i<tops.length;i++)tops[i]=Math.max(tops[i],range[i])
    bones[name]={positions,triangles:faces.slice()}
  }
  const eyes=[globe(rest,skin,LEFT,RIGHT,[3891,4019,4050,7636]),globe(rest,skin,RIGHT,LIDS,[820,948,979,13612])]
  const warp=registrationField(surface,tops,center,skin)
  for(const {positions:p} of Object.values(bones))
    for(let i=0;i<p.length;i+=3){
      p.set(warp(p[i],p[i+1],p[i+2]),i)
      socket(p,i,eyes[0])
      socket(p,i,eyes[1])
    }
  for(const eye of eyes)clearChords(bones,eye)
  const front=caster(bones)
  const depth=(x,y,z)=>{
    const hit=front(x,y)
    if(hit==null)return null
    // A ray through the eye can hit the posterior orbital wall. It is
    // not an anterior support, even on a shallower stylized head.
    for(const eye of eyes)if(hit<=eye.z&&(x-eye.x)**2+(y-eye.y)**2<=eye.r**2)return null
    const d=z-hit
    return d>=2&&d<=21?d:null
  }
  return {bones,depth,front,eyes}
}
