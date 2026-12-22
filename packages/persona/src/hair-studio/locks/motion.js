import {lockContacts} from './motion-contact.js'
import {lockFriction} from './friction.js'

const {min,max,abs,sqrt,cos,sin}=Math
const N=24
export const lockDt=1/60
const step2=lockDt*lockDt
const sleepAfter=15

// One dynamic spine per parent. A leaf normally borrows its spine's motion,
// keeping its *own* rest curve. A colliding leaf can take ownership of its
// state without a position reset. All state lives in stable leaf order.
export function createLockSolver(rig,settings,{scalp,contact,colliders=[]}={}){
  const {frames,parent,parentCount}=rig
  const {centers:rest,axes=rest,kinds,holds,tangents}=frames
  const locks=parent.length,count=locks*N
  if(rest.length!==count*3||!parentCount||holds.length!==locks)throw Error('Invalid motion rig')
  const leaders=new Int32Array(parentCount).fill(-1)
  if(rig.parentRepresentatives)leaders.set(rig.parentRepresentatives)
  const first=new Uint32Array(locks),complex=new Uint8Array(locks)
  const mass=new Float32Array(count),softness=new Float32Array(locks)
  for(let l=0;l<locks;l++){
    const kind=kinds[l],tied=kind==='tail'||kind==='braid'
    const tie=tied?frames.tie?.[l]??-1:-1
    const fixed=max(2,tie+1,Math.floor(holds[l]*(N-1))+1)
    first[l]=l*N+min(fixed,N)
    complex[l]=kind==='curl'||kind==='wave'||kind==='braid'
    softness[l]=kind==='short' ? .32 : kind==='braid' ? .54 : kind==='curl' ? .82 : 1
    for(let j=fixed;j<N;j++)mass[l*N+j]=min(1,(j-fixed+1)*.32)
    const g=parent[l]
    if(g>=parentCount)throw Error('Unknown motion parent')
    if(leaders[g]<0||first[leaders[g]]===(leaders[g]+1)*N)leaders[g]=l
  }
  const leader=new Uint32Array(locks),order=[]
  for(let l=0;l<locks;l++){
    leader[l]=leaders[parent[l]]
    if(parent[leader[l]]!==parent[l])throw Error('Mismatched motion representative')
    if(l===leader[l])order.push(l)
  }
  for(let l=0;l<locks;l++)if(l!==leader[l])order.push(l)
  const p=rest.slice(),velocity=new Float32Array(p.length),delta=new Float32Array(count*4)
  const hit=new Uint8Array(count)
  const twist=new Float32Array(locks),spin=new Float32Array(locks)
  const quiet=new Uint8Array(locks),separate=new Uint8Array(locks)
  const stats={steps:0,parents:0,active:0,sleeping:0,split:0,pinned:0,rails:0,chords:0,nodes:0,gripping:0,sliding:0}
  const surfaces=lockContacts(frames,p,scalp,colliders,stats)
  const traction=lockFriction(frames,p,delta,surfaces,stats)
  const {fan}=traction
  const drive=new Float32Array(6)
  let dirty=true,restored=false,materialSteps=0,materialScale=0
  // A coarse spine uses every second station, retaining authored offsets
  // on the in-between samples. Highly curved shapes use the full resolution.
  // For a ringlet solve the length of its axis, preserving coil phase.
  const nodes=new Uint32Array(count),startNode=new Uint32Array(locks+1)
  const bone=new Float32Array(count),length=new Float32Array(count),offset=new Float32Array(rest.length)
  for(let i=0;i<rest.length;i++)offset[i]=axes[i]-rest[i]
  for(let i=1;i<count;i++)if(i%N){
    const k=3*i
    length[i]=Math.hypot(axes[k]-axes[k-3],axes[k+1]-axes[k-2],axes[k+2]-axes[k-1])
  }
  let n=0
  for(let l=0;l<locks;l++){
    startNode[l]=n
    const end=(l+1)*N
    if(first[l]===end)continue
    const stride=complex[l]||end-first[l]<=10?1:2
    let a=first[l]-1
    nodes[n++]=a
    while(a<end-1){
      const b=min(a+stride,end-1)
      nodes[n++]=b
      bone[b]=Math.hypot(axes[b*3]-axes[a*3],axes[b*3+1]-axes[a*3+1],axes[b*3+2]-axes[a*3+2])
      a=b
    }
  }
  startNode[locks]=n
  function advance(l,time,forceX,forceY,forceZ,ax,ay,az,wind,drag,stiff){
    const begin=startNode[l]+1,end=startNode[l+1]
    const curve=complex[l],flex=softness[l]
    const gain=(.022+.085*stiff*stiff)*.85/flex
    const coupling=leader[l]===l?0:.03
    const parentShift=(leader[l]-l)*N
    stats.nodes+=end-begin
    const tip=(l*N+N-1)*3
    const torque=ax*tangents[tip]+ay*tangents[tip+1]+az*tangents[tip+2]
    const response=(torque*.32+wind*2*sin(time*4+rest[tip+1]*9))*step2
    spin[l]=spin[l]*drag+flex*(response+.006*surfaces.torque[l])-twist[l]*(.039+.052*stiff)
    twist[l]=max(-.5,min(.5,twist[l]+spin[l]))
    for(let j=begin;j<end;j++){
      const i=nodes[j],k=i*3,t=(i%N)/(N-1),w=mass[i]
      const a=p[k],b=p[k+1]-1.61,c=p[k+2]-.01
      const f=step2*w*flex,r=gain+.019*(1-t)
      const wx=wind?wind*(12+4*sin(time*4+b*9)):0
      const wz=wind?wind*4*cos(time*5+a*10):0
      const target=(i+parentShift)*4
      p[k]+=velocity[k]*drag+(forceX+wx+ay*c-az*b)*f+(rest[k]-p[k])*(r+coupling)+coupling*delta[target]
      p[k+1]+=velocity[k+1]*drag+(forceY+az*a-ax*c)*f+(rest[k+1]-p[k+1])*(r+coupling)+coupling*delta[target+1]
      p[k+2]+=velocity[k+2]*drag+(forceZ+wz+ax*b-ay*a)*f+(rest[k+2]-p[k+2])*(r+coupling)+coupling*delta[target+2]
    }
    // Smooth the change in curvature, not the hairstyle itself. Traversing
    // forward/backward alternately limits bias along the moving chain.
    const bend=(curve ? .12 : .085)+stiff*.105
    for(let j=begin;j<end-1;j++){
      const a=3*nodes[j-1],b=3*nodes[j],c=3*nodes[j+1]
      for(let d=0;d<3;d++){
        p[b+d]+=bend*((p[a+d]-rest[a+d])+(p[c+d]-rest[c+d])-2*(p[b+d]-rest[b+d]))
      }
    }
    for(let it=0;it<3;it++){
      for(let j=begin;j<end;j++){
        const s=it===1?end-1+begin-j:j
        const i=nodes[s],k=i*3,a=nodes[s-1],b=a*3
        const x=p[k]-p[b]+offset[k]-offset[b],y=p[k+1]-p[b+1]+offset[k+1]-offset[b+1],z=p[k+2]-p[b+2]+offset[k+2]-offset[b+2]
        const r=sqrt(x*x+y*y+z*z)
        if(r<1e-9)continue
        const push=(1-bone[i]/r)/(mass[i]+mass[a]+.001)
        // Finish from the pin to the tip to bound accumulated stretch.
        const left=it===2?0:push*mass[a],right=it===2?1-bone[i]/r:push*mass[i]
        p[b]+=left*x;p[b+1]+=left*y;p[b+2]+=left*z
        p[k]-=right*x;p[k+1]-=right*y;p[k+2]-=right*z
      }
    }
    for(let j=begin;j<end;j++){
      const i=nodes[j]
      if(i-nodes[j-1]!==2)continue
      const k=3*(i-1)
      for(let d=k;d<k+3;d++)p[d]=rest[d]+.5*(p[d-3]-rest[d-3]+p[d+3]-rest[d+3])
    }
  }

  function wake(lock){
    if(lock===undefined)quiet.fill(0)
    else quiet[lock]=0
  }
  // A contact can displace a midpoint between the coarser dynamic nodes.
  // Recover the individual rest spans once, outwards from the pin. Let the
  // tip draw in when a lock is pulled sideways. Preserve curl offsets by
  // constraining the axis. Clearance wins at infeasible sharp corners.
  function limitStretch(a,b){
    for(let i=a;i<b;i++){
      const k=3*i
      const dx=p[k]-p[k-3]+offset[k]-offset[k-3]
      const dy=p[k+1]-p[k-2]+offset[k+1]-offset[k-2]
      const dz=p[k+2]-p[k-1]+offset[k+2]-offset[k-1]
      const r=sqrt(dx*dx+dy*dy+dz*dz)
      if(r<1e-8)continue
      const s=1-length[i]/r
      p[k]-=dx*s;p[k+1]-=dy*s;p[k+2]-=dz*s
      if(p[k+1]<=1.53&&contact.gap(p[k],p[k+1],p[k+2])<surfaces.margin[i]-.0001){
        contact.project(p,k,surfaces.margin[i])
        hit[i]=1
      }
    }
  }
  function setContact(next,steps=1){
    // A fresh wrapper may share the same depth samples as the last key.
    if(restored||!next?.unchanged||next.gap!==contact?.gap)dirty=true
    restored=false
    contact=next
    materialSteps=next?.moving&&steps>0?steps:0
    materialScale=materialSteps?1/materialSteps:0
  }
  function step(time,shake=0,inertia=[0,0,0],angular){
    const fx=inertia[0]+shake,fy=inertia[1]-(angular?0:5),fz=inertia[2]
    const ax=angular?.x??0,ay=angular?.y??0,az=angular?.z??0
    const wind=(settings.wind??0)*.01,stiff=(settings.stiffness??53)*.01
    const drag=(1-(settings.damping??16)*.005)**2
    const changed=abs(fx-drive[0])+abs(fy-drive[1])+abs(fz-drive[2])+
      .15*(abs(ax-drive[3])+abs(ay-drive[4])+abs(az-drive[5]))>.045
    if(changed||wind){
      drive[0]=fx;drive[1]=fy;drive[2]=fz;drive[3]=ax;drive[4]=ay;drive[5]=az
      wake()
    }
    stats.steps++
    hit.fill(0)
    const friction=min(1.5,max(0,(settings.friction??100)*.01))
    const scale=materialSteps>0?materialScale:0
    stats.gripping=stats.sliding=0
    stats.active=stats.sleeping=stats.split=stats.pinned=stats.rails=stats.chords=stats.nodes=stats.parents=0
    for(let index=0;index<locks;index++){
      const l=order[index],a=first[l],b=(l+1)*N
      if(a===b){stats.pinned++;continue}
      const owner=leader[l],primary=owner===l,shift=(owner-l)*N
      if(quiet[l]>=sleepAfter){
        if((!primary&&quiet[owner]<sleepAfter)||(dirty&&surfaces.awake(contact,a,b))||
          (friction&&scale&&traction.awake(contact,a,b)))quiet[l]=0
        else{stats.sleeping++;continue}
      }
      const independent=primary||separate[l]
      if(independent){
        stats.active++
        if(primary)stats.parents++
        else stats.split++
        advance(l,time,fx,fy,fz,ax,ay,az,wind,drag,stiff)
      }else{
        twist[l]=twist[owner];spin[l]=spin[owner]
        for(let i=a;i<b;i++){
          const k=3*i,d=4*(i+shift)
          const t=mass[i+shift]>mass[i]?mass[i]/mass[i+shift]:1
          p[k]=rest[k]+delta[d]*t
          p[k+1]=rest[k+1]+delta[d+1]*t
          p[k+2]=rest[k+2]+delta[d+2]*t
        }
      }
      const push=contact||scalp||colliders.length?surfaces.resolve(contact,a,b,twist[l],hit,dirty):0
      const grip=traction.correct(contact,a,b,scale,friction,dirty,surfaces.state.surfaceGap,hit)
      if(grip>.000001)limitStretch(a,b)
      let speed=0,error=0,open=false
      for(let i=a;i<b;i++){
        const k=i*3,d=i*4
        if(fan[i])open=true
        const x=p[k]-rest[k],y=p[k+1]-rest[k+1],z=p[k+2]-rest[k+2]
        const dx=x-delta[d],dy=y-delta[d+1],dz=z-delta[d+2]
        speed=max(speed,abs(dx),abs(dy),abs(dz))
        // Dissipate the normal impact without stopping sliding along a
        // moving surface. Scalp and ear hits have no material velocity.
        const normal=traction.normal,onSurface=traction.active[i]
        const impact=hit[i]&&onSurface ? .88*(dx*normal[k]+dy*normal[k+1]+dz*normal[k+2]) : 0
        const retain=hit[i]&&!onSurface ? .12 : 1
        velocity[k]=max(-.015,min(.015,dx*retain-impact*normal[k]))
        velocity[k+1]=max(-.015,min(.015,dy*retain-impact*normal[k+1]))
        velocity[k+2]=max(-.015,min(.015,dz*retain-impact*normal[k+2]))
        delta[d]=x;delta[d+1]=y;delta[d+2]=z
        if(!primary&&independent){
          const id=d+4*shift
          error=max(error,abs(x-delta[id]),abs(y-delta[id+1]),abs(z-delta[id+2]))
        }
        delta[d+3]=twist[l]*(i-a+1)/(b-a)
      }
      // Do not rejoin on opposite sides of the same support. Require both
      // converged displacement and consecutive frames without obstruction.
      if(!primary){
        if(push>.002||error>.001||grip>.00025)separate[l]=8
        else if(separate[l])separate[l]--
      }
      quiet[l]=!open&&!wind&&speed<.000045&&abs(spin[l])<.0006?quiet[l]+1:0
    }
    if(materialSteps>0)materialSteps--
    dirty=false
    return delta
  }

  const state={positions:p,velocity,twist,spin,quiet,separate,drive,...surfaces.state,...traction.state}
  function snapshot(){
    const out={steps:stats.steps,dirty,materialScale,materialSteps}
    for(const [name,array] of Object.entries(state))out[name]=array.slice()
    return out
  }
  function restore(saved){
    for(const [name,array] of Object.entries(state)){
      if(saved?.[name]?.length!==array.length)throw Error('Hair motion checkpoint does not match rig')
    }
    for(const [name,array] of Object.entries(state))array.set(saved[name])
    stats.steps=saved.steps;dirty=saved.dirty;restored=true
    materialScale=saved.materialScale;materialSteps=saved.materialSteps
    for(let l=0;l<locks;l++){
      const a=first[l],b=(l+1)*N
      for(let i=a;i<b;i++){
        const k=i*3,d=i*4
        delta[d]=p[k]-rest[k];delta[d+1]=p[k+1]-rest[k+1];delta[d+2]=p[k+2]-rest[k+2]
        delta[d+3]=twist[l]*(i-a+1)/(b-a)
      }
    }
  }
  return {step,setContact,wake,snapshot,restore,delta,fan,positions:p,stats}
}

// A loop's endpoint poses differ, so welding them would create a one-key
// hold. Equalize excessive velocity at the join with the adjacent velocities.
// Shift each endpoint by A and its neighbor by A/4. The seam step shrinks by
// 2A and the mean adjacent step grows by 3A/4. Keep the correction local.
export function smoothLockSeam(samples){
  if(samples.length<5)return
  const a=samples.at(-2).motion,b=samples.at(-1).motion,c=samples[0].motion,d=samples[1].motion
  if(!a||!b||!c||!d||a.length!==b.length||a.length!==c.length||a.length!==d.length)
    throw Error('Incompatible hair loop samples')
  const previous=samples.at(-2).fan,end=samples.at(-1).fan,start=samples[0].fan,next=samples[1].fan
  if(previous&&end&&start&&next){
    // Match the lateral spread velocity too. The encoded range is small
    // enough that one byte of noise is invisible. Never wrap at 0 or 255.
    const byte=x=>max(0,min(255,Math.round(x)))
    for(let j=0;j<start.length;j++){
      if(j%N===0)continue
      const jump=start[j]-end[j],error=jump-.5*(end[j]-previous[j]+next[j]-start[j])
      if(abs(error)<2||error*jump<=0)continue
      const shift=Math.sign(error)*min(.5*abs(jump),abs(error)/2.75)
      previous[j]=byte(previous[j]+.25*shift);end[j]=byte(end[j]+shift)
      start[j]=byte(start[j]-shift);next[j]=byte(next[j]-.25*shift)
    }
  }
  for(let k=4;k<c.length;k+=4){
    if(k%(4*N)===0)continue
    const x=c[k]-b[k],y=c[k+1]-b[k+1],z=c[k+2]-b[k+2]
    const ex=x-.5*(b[k]-a[k]+d[k]-c[k])
    const ey=y-.5*(b[k+1]-a[k+1]+d[k+1]-c[k+1])
    const ez=z-.5*(b[k+2]-a[k+2]+d[k+2]-c[k+2])
    const r=sqrt(ex*ex+ey*ey+ez*ez)
    const aligned=ex*x+ey*y+ez*z
    if(r>.0005&&aligned>0){
      const factor=min(1/2.75,.005/r,.5*aligned/(r*r))
      adjust(k,factor*ex);adjust(k+1,factor*ey);adjust(k+2,factor*ez)
    }
    const spin=c[k+3]-b[k+3],roll=spin-.5*(b[k+3]-a[k+3]+d[k+3]-c[k+3])
    if(roll*spin>0)adjust(k+3,Math.sign(roll)*min(.035,.5*abs(spin),abs(roll)/2.75))
  }
  function adjust(k,shift){
    a[k]+=.25*shift;b[k]+=shift;c[k]-=shift;d[k]-=.25*shift
  }
}
