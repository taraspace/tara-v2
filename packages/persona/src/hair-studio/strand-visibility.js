// Visibility is measured in the fitted hair frame. The grid covers the
// entire groom, independent of pan, output resolution and temporal jitter.
// Use a fixed portrait scale for the error bounds and store bends in metres.
import {pixelsPerMetre} from './strand-budget.js'
const {abs,min,max,sqrt,ceil,floor}=Math

// The first two axes span the image plane. A roll about the viewing axis
// cannot expose any new hair. Prefer the head's local up except at a pole.
export function viewAxes([x,y,z]){
  const length=sqrt(x*x+z*z)
  const u=length>1e-6?z/length:1,v=length>1e-6?-x/length:0
  return [u,0,v,y*v,z*u-x*v,-y*u,x,y,z]
}

// Rasterize only the opaque body. A layer of clothing can move or disappear
// independently of the current hairstyle. Require all four corners of a
// grid cell to occlude a sample, leaving a small guard band at the hairline.
function rasterBody({positions,index},axes,step,half,depth){
  const side=half*2
  const [ux,uy,uz,vx,vy,vz,wx,wy,wz]=axes
  const xyz=new Float32Array(positions.length)
  for(let j=0;j<positions.length;j+=3){
    const x=positions[j],y=positions[j+1]-1.51,z=positions[j+2]-.01
    xyz[j]=half+(ux*x+uy*y+uz*z)*step
    xyz[j+1]=half+(vx*x+vy*y+vz*z)*step
    xyz[j+2]=(wx*x+wy*y+wz*z)*pixelsPerMetre
  }
  for(let i=0;i<index.length;i+=3){
    const a=3*index[i],b=3*index[i+1],c=3*index[i+2]
    const x=xyz[a],y=xyz[a+1],z=xyz[a+2]
    const dx=xyz[b]-x,dy=xyz[b+1]-y,sx=xyz[c]-x,sy=xyz[c+1]-y
    const det=dx*sy-dy*sx
    if(abs(det)<1e-8)continue
    const x0=max(0,ceil(x+min(0,dx,sx))),x1=min(side-1,floor(x+max(0,dx,sx)))
    const y0=max(0,ceil(y+min(0,dy,sy))),y1=min(side-1,floor(y+max(0,dy,sy)))
    for(let row=y0;row<=y1;row++)for(let col=x0;col<=x1;col++){
      const r=((col-x)*sy-(row-y)*sx)/det,q=((row-y)*dx-(col-x)*dy)/det
      if(r<0||q<0||r+q>1)continue
      const id=row*side+col
      depth[id]=max(depth[id],z+r*(xyz[b+2]-z)+q*(xyz[c+2]-z))
    }
  }
}

// Sort sample indices rather than encoded draw spans. Endpoints at the
// tips have no successor, so exclude those from the counting sort.
function frontToBack({starts,z}){
  const count=new Uint32Array(8192),bin=new Uint16Array(z.length)
  for(let i=1;i<starts.length;i++)for(let j=starts[i-1];j<starts[i]-1;j++){
    const key=max(0,min(8191,4096.5-(z[j]+z[j+1])*(1000/pixelsPerMetre)|0))
    bin[j]=key
    count[key]++
  }
  let n=0
  for(let i=0;i<count.length;i++){
    const value=count[i]
    count[i]=n
    n+=value
  }
  const order=new Uint32Array(n)
  for(let i=1;i<starts.length;i++)for(let j=starts[i]-2;j>=starts[i-1];j--)order[count[bin[j]]++]=j
  return order
}

// A deposited section contributes proportional to projected length and
// physical diameter. Thin isolated hairs should survive even when their
// midpoint is hidden, so keep a mix of mean and peak transmission.
export function visibility(samples,body,axes,grid=1.3){
  const {x,y,z,width,extent}=samples
  const half=min(1024,ceil(extent/grid)+2),side=half*2
  const mass=new Float32Array(side*side),depth=new Float32Array(side*side).fill(-Infinity)
  if(body)rasterBody(body,axes,pixelsPerMetre/grid,half,depth)
  const weights=new Float32Array(x.length),order=frontToBack(samples)
  const inv=1/grid,clearance=.004*pixelsPerMetre
  for(let i=0;i<order.length;i++){
    const j=order[i],dx=x[j+1]-x[j],dy=y[j+1]-y[j],len=sqrt(dx*dx+dy*dy)
    const n=1+(len*inv|0),amount=len*inv*inv/n
    const w0=width[j],dw=width[j+1]-w0
    let sum=0,peak=0
    for(let k=0;k<n;k++){
      const t=(k+.5)/n,px=half+(x[j]+dx*t)*inv,py=half+(y[j]+dy*t)*inv
      const col=px|0,row=py|0,w=w0+dw*t
      if(col<0||row<0||col>=side-1||row>=side-1){
        sum+=w
        peak=max(peak,w)
        continue
      }
      const r=col+row*side,s=r+side
      if(z[j]+t*(z[j+1]-z[j])+clearance<min(depth[r],depth[r+1],depth[s],depth[s+1]))continue
      const h=px-col,v=py-row,a=(1-h)*(1-v),b=h*(1-v),c=(1-h)*v,d=h*v
      const density=mass[r]*a+mass[r+1]*b+mass[s]*c+mass[s+1]*d
      if(density>12)continue
      const coverage=w*amount
      mass[r]+=coverage*a
      mass[r+1]+=coverage*b
      mass[s]+=coverage*c
      mass[s+1]+=coverage*d
      const contribution=w*Math.exp(-density)
      sum+=contribution
      peak=max(peak,contribution)
    }
    weights[j]=3.55*(.42*sum/n+.58*peak)*Math.pow(max(.1,min(3,.27/(w0+.5*dw+.01))),.24)
  }
  return weights
}

// For a fast turn there may be no matching camera bake yet. Use the
// existing fitted extinction volume to estimate visibility from all 26
// lattice directions. Each sweep carries transmission from the previous
// voxel. Empty boundary cells face open air, never the opposite edge.
export function angularVisibility(samples,grid,scalp){
  const {w,h,l,ox,oy,oz,scale,bytes}=grid,plane=w*h,n=plane*l
  const mass=new Float32Array(n),sum=new Float32Array(n),peak=new Float32Array(n)
  const ray=new Float32Array(n).fill(1),p=[0,0,0]
  for(let k=1;k<l-1;k++)for(let j=1;j<h-1;j++)for(let i=1;i<w-1;i++){
    const id=k*plane+j*w+i
    mass[id]=bytes[id*4]/128
    if(!scalp)continue
    p[0]=ox+i/scale;p[1]=oy+j/scale;p[2]=oz+k/scale
    const a=p[0],b=p[1],c=p[2]
    scalp.project(p,0,-.01)
    if(p[0]!==a||p[1]!==b||p[2]!==c)mass[id]+=3
  }
  for(let a=-1;a<=1;a++)for(let b=-1;b<=1;b++)for(let c=-1;c<=1;c++){
    const step=a+b*w+c*plane
    if(!step)continue
    const sign=step<0?1:-1,strength=2.6*sqrt(a*a+b*b+c*c)
    for(let k=sign>0?1:l-2;k>0&&k<l-1;k+=sign)for(let j=sign>0?1:h-2;j>0&&j<h-1;j+=sign){
      let id=k*plane+j*w+(sign>0?1:w-2)
      for(let i=1;i<w-1;i++,id+=sign){
        const before=ray[id+step]
        if(!mass[id]){ray[id]=before;continue}
        const after=ray[id]=before*Math.exp(-strength*mass[id])
        const m=sqrt(before*after)
        peak[id]=max(peak[id],m)
        sum[id]+=m
      }
    }
  }
  for(let j=0;j<n;j++)sum[j]=mass[j]?Math.pow(peak[j],.4)*Math.pow(sum[j]/26,.6):1
  const {x,y,z,width,starts}=samples,weights=new Float32Array(x.length)
  for(let i=0;i<x.length;i++){
    const u=(x[i]/pixelsPerMetre-ox)*scale,v=(y[i]/pixelsPerMetre+1.51-oy)*scale
    const s=(z[i]/pixelsPerMetre+.01-oz)*scale
    let value=1
    if(u>=0&&u<w-1&&v>=0&&v<h-1&&s>=0&&s<l-1){
      const j=(u|0)+(v|0)*w+(s|0)*plane,k=j+plane
      const a=u-(u|0),b=v-(v|0),c=s-(s|0)
      const near=(1-b)*((1-a)*sum[j]+a*sum[j+1])+b*((1-a)*sum[j+w]+a*sum[j+w+1])
      const far=(1-b)*((1-a)*sum[k]+a*sum[k+1])+b*((1-a)*sum[k+w]+a*sum[k+w+1])
      value=near*(1-c)+far*c
    }
    weights[i]=3.55*width[i]*value
  }
  for(let i=1;i<starts.length;i++)for(let j=starts[i-1];j<starts[i]-1;j++)
    weights[j]=max(weights[j],weights[j+1])
  return weights
}
