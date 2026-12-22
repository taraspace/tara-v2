import {MathUtils} from 'three'
import {N,stride} from './curves.js'
import {transportFrames} from './locks/frames.js'
import {projectSupport} from './locks/support.js'
import {fromContact} from './contact.js'
import {scalpOrigin} from './scalp-field.js'

const end=N-1
const {min}=Math
const {smoothstep,clamp}=MathUtils

// A bundle is substantially wider than the fibers that it replaces.
// On loose ends, tuck some of the extra space into the garment's free
// clearance. The bias lives in the bind pose so wind and playback move
// freely. Never pull a tied length or a curl out of shape.
function drape(rest,field,scalp){
  const p=rest.centers,base=p.slice()
  // Keep the authored lift but distribute excessive clearance at the
  // crown, where the broad sections can otherwise form two peaks.
  if(scalp){
    const shell=new Float32Array(3)
    for(let k=0;k<p.length;k+=3){
      const x=p[k],y=p[k+1]-scalpOrigin[1],z=p[k+2]-scalpOrigin[2]
      if(y<.054)continue
      const r=Math.hypot(x,y,z)
      shell[0]=.35*x;shell[1]=scalpOrigin[1]+.35*y;shell[2]=scalpOrigin[2]+.35*z
      scalp.project(shell,0,0)
      const surface=Math.hypot(shell[0],shell[1]-scalpOrigin[1],shell[2]-scalpOrigin[2])
      const excess=clamp(r-surface-.015,0,.04)
      const pull=.72*excess*smoothstep(y/r,.47,.84)*smoothstep(y,.054,.094)/r
      base[k]-=x*pull;base[k+1]-=y*pull;base[k+2]-=z*pull
    }
  }
  if(!field)return base
  const a=new Float32Array(N),b=new Float32Array(N)
  for(let i=0;i<rest.lengths.length;i++){
    if(rest.tie[i]>=0||rest.kinds[i]==='curl')continue
    for(let j=0;j<N;j++){
      const k=i*stride+3*j,x=p[k],y=p[k+1],z=p[k+2]
      const free=(1.-smoothstep(y,1.28,1.50))*smoothstep(j/end,.45,.96)
      const clearance=clamp(field.gap(x,y,z)-.012,0,.046)
      a[j]=-Math.sign(z)*free*clearance*smoothstep(Math.abs(z),.058,.103)
    }
    for(let j=1;j<N-1;j++)b[j]=.25*(a[j-1]+a[j+1])+.5*a[j]
    b[end]=.78*a[end]+.22*a[end-1]
    for(let j=1;j<N-1;j++)a[j]=.25*(b[j-1]+b[j+1])+.5*b[j]
    a[end]=b[end]
    for(let j=0;j<N;j++)base[i*stride+3*j+2]+=a[j]
  }
  return base
}

// Follow the same drivers as the active Hair Studio render mode. Use
// follower IDs and trimmed station times, never the sorted GPU draw order.
// Sampling a handful of members keeps thick locks together through a turn.
export function illustratedMotion(view,locks,rest){
  const centers=rest.centers.slice()
  let previous=[],frame,base
  return (studio,hybrid,force)=>{
    const u=hybrid?.uniforms??view.mesh.material.uniforms
    const motion=hybrid?u.framesMap.value:view.motion
    const mode=u.offsetMode?.value
    const offsets=(mode===1||mode===2)&&u.offsets.value
    const slots=mode===2&&u.slotMap.value
    const body=(mode===0||u.checkBody?.value)&&u.bodyField.value
    const support=u.checkSupport?.value&&u.supportA.value
    const key=[motion,motion.version,mode,offsets,offsets?.version,slots,body,body?.version,
      support,support?.version,u.supportB?.value.version,u.supportMix?.value]
    if(!force&&key.every((x,i)=>x===previous[i]))return
    previous=key
    base??=drape(rest,studio.contact,studio.scalp)
    const field=body&&body.image.data.length>1?fromContact(body.image.data):null
    const pose=motion.image.data,correction=offsets&&offsets.image.data
    const {times}=view.fibers,bake=hybrid&&studio.locks
    const delta=hybrid&&hybrid.frames!==bake.rig.frames
    for(let i=0;i<locks.length;i++){
      const {paths,guides,widths}=locks[i]
      const n=min(paths.length,12)
      for(let j=0;j<N;j++){
        const k=i*stride+3*j
        let x=0,y=0,z=0
        for(let sample=0;sample<n;sample++){
          const m=Math.floor((sample+.5)*paths.length/n),id=paths[m]
          if(hybrid){
            if(!delta)break
            const t=bake.fiberLocks[id]*stride+3*j
            const p=hybrid.frames.centers,q=bake.rig.frames.centers
            x+=p[t]-q[t];y+=p[t+1]-q[t+1];z+=p[t+2]-q[t+2]
          }else{
            const station=id*N+j,t=times?.[station]??j
            const a=4*(guides[m]*N+Math.floor(t)),b=t>=end?a:a+4,f=t%1
            x+=pose[a]+(pose[b]-pose[a])*f
            y+=pose[a+1]+(pose[b+1]-pose[a+1])*f
            z+=pose[a+2]+(pose[b+2]-pose[a+2])*f
            if(correction){
              const q=4*(slots?slots.image.data[station]-1:station)
              if(q>=0){
                x+=.001*(correction[q]-128)
                y+=.001*(correction[q+1]-128)
                z+=.001*(correction[q+2]-128)
              }
            }
          }
        }
        centers[k]=base[k]+x/n
        centers[k+1]=base[k+1]+y/n
        centers[k+2]=base[k+2]+z/n
        if(!j)continue
        const depth=widths[j*2+1]
        field?.project(centers,k,.004+.64*depth)
        if(support)projectSupport(centers,k,support.image.data,u.supportB.value.image.data,u.supportMix.value)
        studio.scalp?.project(centers,k,.002+.52*depth)
      }
    }
    return frame=transportFrames(rest,centers,frame)
  }
}
