import {hairline} from '../portrait/scalp.js'
import {earColliders,scalpOrigin} from './scalp-field.js'
import {random,lerp,smooth} from '../portrait/surface.js'
import {N,stride,surfaceCount} from './curves.js'
const {hypot,atan2,cos,sin,max,min,abs,sqrt,floor,PI}=Math
// An azimuthal chart around the crown avoids a seam through the top.
// One cell is roughly two millimetres on the scalp.
const scale=48,w=320,c=w/2 // Half the chart spans more than π radians.
const field=()=>new Float32Array(w*w)
const near=[1,-1,w,-w]
function sample(a,x,y){
  const i=floor(x)+floor(y)*w,u=x-floor(x),v=y-floor(y)
  return lerp(lerp(a[i],a[i+1],u),lerp(a[i+w],a[i+w+1],u),v)
}
function blur(a,n){
  const temp=field()
  for(let pass=0;pass<n;pass++){
    for(let i=w+1;i<a.length-w-1;i++)temp[i]=.25*(a[i-1]+2*a[i]+a[i+1])
    for(let i=w+1;i<a.length-w-1;i++)a[i]=.25*(temp[i-w]+2*temp[i]+temp[i+w])
  }
  return a
}

// Rasterise the actual triangle UVs. Keep the outermost sample, without
// averaging unrelated texture islands across a seam.
function surfaceChart(geo,map,radius){
  const p=geo.attributes.position.array,idx=geo.index.array
  const {width,height,gray,uv}=map
  if(idx.length>600000)return
  const xy=new Float32Array(p.length)
  for(let i=0;i<p.length;i+=3){
    const x=p[i],y=p[i+1]-scalpOrigin[1],z=p[i+2]-scalpOrigin[2]
    const r=hypot(x,z),d=scale*atan2(r,y)/max(1e-10,r)
    xy[i]=c+d*x;xy[i+1]=c+d*z;xy[i+2]=hypot(x,y,z)*1000
    if(y<-.118||hypot(d*x,d*z)>c-5||xy[i+2]>180||xy[i+2]<40)return
  }
  const coverage=field(),depth=field(),tone=field(),skin=field(),mask=field(),edge=field()
  let work=0,folds=0
  for(let k=0;k<idx.length;k+=3){
    const a=idx[k]*3,b=idx[k+1]*3,d=idx[k+2]*3
    const x=xy[a],y=xy[a+1],u=xy[b]-x,v=xy[b+1]-y,s=xy[d]-x,t=xy[d+1]-y
    const det=u*t-s*v
    if(abs(det)<1e-6)continue
    const x0=Math.ceil(x+min(0,u,s)),x1=x+max(0,u,s)
    const y0=Math.ceil(y+min(0,v,t)),y1=y+max(0,v,t)
    // Bound work for a damaged mesh with many overlapping giant faces.
    work+=(floor(x1)-x0+1)*(floor(y1)-y0+1)
    if(work>6000000)return
    for(let j=y0;j<=y1;j++)for(let i=x0;i<=x1;i++){
      const m=((i-x)*t-(j-y)*s)/det,n=((j-y)*u-(i-x)*v)/det,l=1-m-n
      if(min(l,m,n)<-1e-5)continue
      const r=xy[a+2]*l+xy[b+2]*m+xy[d+2]*n,id=i+j*w
      if(depth[id]&&abs(depth[id]-r)>15)folds++
      if(r<=depth[id])continue
      const at=q=>(uv[q]*l+uv[q+2]*m+uv[q+4]*n)/65535
      const tx=min(width-1,max(0,floor(at(k*2)*width))),ty=min(height-1,max(0,floor((1-at(k*2+1))*height)))
      coverage[id]=map.coverage[k/3]/255
      depth[id]=r;tone[id]=gray[ty*width+tx]
    }
  }
  const lift=field(),cells=[]
  let outside=0,buried=0,free=0,partial=0
  for(let i=w+1;i<depth.length-w-1;i++){
    const x=i%w-c,z=floor(i/w)-c,a=atan2(x,z),b=PI/2-hypot(x,z)/scale
    skin[i]=radius(a,b)
    edge[i]=(b-hairline(a,false))*scale
    if(!depth[i])continue
    // A loose key may include neck triangles made almost entirely of
    // mannequin colour. Only real overhangs should count against the fit.
    if(edge[i]<-3)outside+=coverage[i]
    if(edge[i]<0||skin[i]<45)continue
    // A skin collision can push hair over an ear, but it cannot decide
    // where short hair should stop. Use the same ellipsoids as motion
    // and leave room for the padded rim in the rendering field.
    const [ex,ey,ez,rx,ry,rz]=earColliders[x<0?0:1]
    const r=skin[i]*.001
    const ear=hypot((sin(a)*cos(b)*r-ex)/rx,(sin(b)*r+scalpOrigin[1]-ey)/ry,
      (cos(a)*cos(b)*r+scalpOrigin[2]-ez)/rz)
    edge[i]=min(edge[i],(ear-1.36)*12)
    if(edge[i]<0)continue
    cells.push(i)
    mask[i]=1
    lift[i]=depth[i]-skin[i]
    if(lift[i]<-6)buried++
    if(lift[i]>45)free++
    if(coverage[i]>.1&&coverage[i]<.8)partial++
  }
  // Only a supported, predominantly single-layer surface with a measurable
  // mixed-key boundary can describe a taper. Keep overhangs, bangs, loose
  // locks, poor fits and untextured cuts on the volume solver.
  const n=cells.length
  if(n<scale*scale||outside>.06*n||folds>.06*n||buried>.1*n||free>.05*n||partial<.025*n)return
  return {coverage,mask,lift,tone,skin,edge,cells}
}

// The smaller eigenvector of the image structure tensor runs along a
// ridge. Accumulate in double-angle space so opposite tangents agree.
function flow({lift,mask,tone,coverage,cells}){
  const xx=field(),xz=field(),mass=field()
  const extent=blur(mask.slice(),18),height=blur(lift.slice(),8)
  const support=blur(coverage.slice(),5)
  for(const i of cells){
    if(near.some(d=>!mask[i+d]))continue
    for(const src of [tone,lift]){
      const x=src[i+1]-src[i-1],z=src[i+w]-src[i-w]
      const v=x*x+z*z,k=1/(v+(src===tone?100:9))
      xx[i]+=(z*z-x*x)*k;xz[i]-=2*x*z*k;mass[i]+=v*k
    }
  }
  blur(xx,8);blur(xz,8);blur(mass,8)
  const dx=field(),dz=field()
  let sx=0,sz=0,total=0
  for(const i of cells){
    const phi=.5*atan2(xz[i],xx[i]),x=cos(phi),z=sin(phi)
    const weight=hypot(xx[i],xz[i])/(mass[i]+.06)
    const nx=extent[i+1]-extent[i-1],nz=extent[i+w]-extent[i-w]
    const k=smooth(4,14,height[i])*support[i]*weight
    // At an exposed, lifted rim the hair leaves the scalp and turns
    // inward. On a tapered edge it exits the volume in the other sense.
    const vote=k*(nx*x+nz*z)
    sx+=vote*x;sz+=vote*z;total+=abs(vote)
    dx[i]=x;dz[i]=z
  }
  const strength=hypot(sx,sz)
  // Require both a substantial rim and agreement about which way it
  // launches. A flat texture or conflicting fronts cannot set the sign.
  if(total<1||strength<.28*total)return
  sx/=strength;sz/=strength
  const u=field(),v=field()
  for(const i of cells){
    const x=i%w-c,z=floor(i/w)-c
    const gravity=smooth(0,scale*1.8,hypot(x,z))*(1-smooth(3,16,height[i]))
    const a=sx+x*gravity/scale,b=sz+z*gravity/scale
    const sign=a*dx[i]+b*dz[i]<0?-1:1
    const trust=smooth(.05,.48,hypot(xx[i],xz[i])/(mass[i]+.06))
    u[i]=lerp(a,dx[i]*sign,trust)
    v[i]=lerp(b,dz[i]*sign,trust)
  }
  // Transport signs between adjacent cells. Preserve the measured line,
  // relaxing it only where no consistent direction is visible.
  for(let pass=0;pass<12;pass++){
    for(const i of cells){
      let x=.25*u[i],z=.25*v[i]
      for(const d of near){x+=u[i+d];z+=v[i+d]}
      const dot=x*dx[i]+z*dz[i],k=hypot(xx[i],xz[i])/(mass[i]+.06)
      x=lerp(x,dx[i]*dot,k);z=lerp(z,dz[i]*dot,k)
      const r=hypot(x,z)||1
      u[i]=x/r;v[i]=z/r
    }
  }
  for(const i of cells){
    const nx=extent[i+1]-extent[i-1],nz=extent[i+w]-extent[i-w]
    const r=hypot(nx,nz)||1
    const relief=smooth(2,13,height[i])
    const x=i%w-c,z=floor(i/w)-c
    const radial=(1-smooth(.6,.97,support[i]))*.76
    const a=lerp(lerp(u[i],sx,.26*relief),x/scale,radial)
    const b=lerp(lerp(v[i],sz,.26*relief),z/scale,radial)
    const launch=smooth(.015,.13,r)*smooth(4,12,height[i])*smooth(.3,.69,support[i])
    u[i]=lerp(a,nx/r,launch*.82);v[i]=lerp(b,nz/r,launch*.82)
  }
  blur(u,11);blur(v,11)
  return {u,v,height,support,extent}
}

export function surfaceFibers(geo,map,radius,count=20000){
  if(!map?.coverage||!radius||count<2)return
  const chart=surfaceChart(geo,map,radius)
  if(!chart)return
  const {cells,mask,skin,edge}=chart
  const data=flow(chart)
  if(!data)return
  const {u,v,height,support,extent}=data
  // Feather the key on the scalp over about 20 mm. Restore the exposed
  // rim wherever the mesh itself stands well above the skull.
  const fade=blur(chart.coverage.slice(),200)
  for(const i of cells){
    const raised=smooth(10,19,height[i])
    fade[i]=lerp(smooth(.46,.99,fade[i])**5,1,raised)
  }
  const out=new Float32Array(count*stride),rng=random(317),widths=new Uint8Array(count*N)
  // The disk stretches the lower scalp. Weight root sampling by solid
  // angle, with extra roots along a lifted hairline.
  const cumulative=new Float64Array(cells.length)
  let total=0
  for(let k=0;k<cells.length;k++){
    const i=cells[k],x=i%w-c,z=floor(i/w)-c,theta=hypot(x,z)/scale
    const factor=theta?sin(theta)/theta:1
    const launch=smooth(2,12,height[i])*(1-smooth(.45,.96,extent[i]))
    const area=smooth(.6,4,edge[i])
    const weight=area*factor*smooth(.31,.86,support[i])*(1+7*launch)
    total+=weight;cumulative[k]=total
  }
  if(!total)return
  const density=field()
  const demand=field(),optical=field(),coords=new Float32Array(count*N*2)
  const main=surfaceCount(count)
  for(let id=0;id<count;id++){
    // Spend the rest of the fixed budget on a lower layer where the
    // traced paths left sparse coverage. Keep intentional openings.
    if(id===main){
      blur(density,4)
      let sum=0,target=0
      for(const i of cells){
        const a=hypot(i%w-c,floor(i/w)-c)/scale
        const area=a?sin(a)/a:1
        demand[i]=area*smooth(.32,.87,support[i])*smooth(.25,2,edge[i])
        target+=demand[i];sum+=density[i]
      }
      if(!target||!sum)return
      total=0
      for(let k=0;k<cells.length;k++){
        const i=cells[k]
        total+=max(0,1.05*demand[i]*sum/target-density[i])
        cumulative[k]=total
      }
    }
    if(!(total>0))return
    let lo=0,hi=cells.length-1
    const r=total*rng()
    while(lo<hi){const mid=(lo+hi)>>1;if(r<cumulative[mid])hi=mid;else lo=mid+1}
    const i=cells[lo],p=id*stride
    let x=i%w+(rng()-.5)*.98,z=floor(i/w)+(rng()-.5)*.98
    const power=smooth(.4,.98,support[i])
    const distance=(6+power*(16+min(26,max(0,height[i])*1.6)))*(.62+.66*rng())
    const layer=id<main?.45+.64*sqrt(rng()):.14+.26*rng(),phase=rng()*2*PI
    const twist=(rng()-.5)*(id<main?.18:1.2)
    const ds=distance/(N-1)
    let dx=u[i],dz=v[i]
    for(let j=0;j<N;j++){
      const t=j/(N-1),k=p+j*3
      if(j){
        dx=lerp(dx,sample(u,x,z),.45)
        dz=lerp(dz,sample(v,x,z),.45)
        const step=ds/max(.5,hypot(dx,dz)),a=x+step*(dx+twist*dz),b=z+step*(dz-twist*dx)
        const confidence=smooth(.15,.86,sample(mask,a,b))*smooth(1,6,sample(edge,a,b))*smooth(.48,.93,sample(support,a,b))
        x+=(a-x)*confidence;z+=(b-z)*confidence
      }
      const f=hypot(x-c,z-c)/scale,az=atan2(x-c,z-c)
      coords[2*(id*N+j)]=x;coords[2*(id*N+j)+1]=z
      optical[Math.round(x)+Math.round(z)*w]+=1
      const taper=sample(fade,x,z)

      if(j)density[Math.round(x)+Math.round(z)*w]+=ds*power
      const vol=max(1.5,sample(height,x,z)+.52*sin(phase+4*t))*(.05+1.05*taper)
      const lift=layer*vol*sin(min(1,t/.31)*PI*.5)*(1-.22*t*t)
      const len=(sample(skin,x,z)+lift)*.001
      out[k]=len*sin(f)*sin(az)
      out[k+1]=scalpOrigin[1]+len*cos(f)
      out[k+2]=scalpOrigin[2]+len*sin(f)*cos(az)
    }
  }
  // Many tips can converge on one fade cell. Reduce their widths so
  // they do not turn a lightly covered patch into an opaque spike.
  blur(optical,6)
  for(let i=0;i<widths.length;i++){
    const x=coords[i*2],y=coords[i*2+1]
    const area=sample(fade,x,y)
    const step=hypot(x-c,y-c)/scale
    const target=count*N/cells.length*(step?sin(step)/step:1)
    const amount=min(1,.42*target/(sample(optical,x,y)+.1))
    widths[i]=Math.round(255*area*lerp(amount,1,smooth(.65,.96,area)))
  }
  return {fibers:out,widths}
}
