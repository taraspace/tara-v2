import {Quaternion,Vector3} from 'three'
import {N} from '../curves.js'
import {scalpOrigin} from '../scalp-field.js'

const origin=new Vector3(...scalpOrigin)
const identity=new Quaternion()
// Group pivots in metres and rotations in radians. These soft bounds
// apply to exported rigs only, never to solver data or editor playback.
const shiftLimit=.036,swingLimit=.09,blendRadius=.096
const attenuation=(value,limit)=>1-Math.tanh(value/limit)*limit/value
const point=(array,i)=>new Vector3().fromArray(array,i)

// Deterministic weighted k-means on the path, rather than just proximity
// on the scalp. The hair behind a shoulder should not share the same
// swing as a lock with a nearby root falling onto the chest.
function chains(centers,groups,limit){
  const rows=groups.map((_,i)=>{
    const row=[]
    for(const j of [4,11,17,23]){
      const p=3*(i*N+j)
      row.push(centers[p],centers[p+1],centers[p+2])
    }
    return row
  })
  const distance=(x,y)=>x.reduce((s,v,k)=>s+(v-y[k])**2,0)
  const means=[],assignment=new Uint16Array(rows.length)
  for(let j=0;j<Math.min(limit,groups.length);j++){
    let id=0,max=-1
    for(let i=0;i<rows.length;i++){
      const score=groups[i].length*(j?Math.min(...means.map(m=>distance(m,rows[i]))):1)
      if(score>max){max=score;id=i}
    }
    if(max<1e-12)break
    means.push(rows[id].slice())
  }
  let result
  for(let p=0;p<5;p++){
    result=means.map(()=>[])
    for(let i=0;i<rows.length;i++){
      let best=Infinity
      for(let j=0;j<means.length;j++){
        const d=distance(rows[i],means[j])
        if(d<best){best=d;assignment[i]=j}
      }
      result[assignment[i]].push(i)
    }
    for(let j=0;j<means.length;j++){
      const members=result[j]
      if(!members.length)continue
      const count=members.reduce((n,i)=>n+groups[i].length,0)
      means[j].fill(0)
      for(const i of members)for(let k=0;k<means[j].length;k++)
        means[j][k]+=rows[i][k]*groups[i].length/count
    }
  }
  return result.filter(g=>g.length)
}

export function clipFor(locks,{motion,fps=30,clipName,sample=false,loop=false}){
  if(!(Number.isFinite(fps)&&fps>0&&fps<=1000))throw Error('Invalid hair frame rate')
  if(motion!==undefined){
    if(!Array.isArray(motion)||motion.length<2||!motion.every(f=>
      f instanceof Float32Array&&f.length===locks*N*4&&f.every(Number.isFinite)))
      throw Error('The animation does not match the fitted hair locks.')
    // Dynamic supplies distinct periodic keys. glTF plays the time of
    // the final authored key, so append the closing key explicitly.
    const frames=loop?[...motion,motion[0]]:motion
    return {name:clipName||(sample?'Sample swing':'Baked swing'),fps,count:frames.length,
      motion:frames,sample:!!sample,loop:!!loop}
  }
  return {name:'Sample swing',fps,count:Math.max(3,Math.round(2*fps)+1),sample:true,loop:false}
}

// Compress many lock tracks into a few short chains. Fit absolute pivots
// in head space, then undo the parent transform before writing GLB tracks.
// The head stays fixed, including during secondary motion.
export function gameRig(bake,clip,near,{portrait=false}={}){
  const {groups}=bake.clusters,{centers}=bake.rig.frames
  const stations=portrait?[6,12,18,23]:near?[8,16,23]:[12,23]
  const bones=[{name:'Head',parent:-1,rest:new Vector3()}]
  const first=new Uint8Array(groups.length)
  for(const members of chains(centers,groups,portrait?8:near?5:2)){
    const count=members.reduce((s,id)=>s+groups[id].length,0)
    for(const i of members)first[i]=bones.length
    const weight=i=>groups[i].length/count
    const sample=(j,f)=>{
      let twist=0
      const position=new Vector3()
      for(const i of members){
        const k=i*N+j
        position.addScaledVector(point(centers,k*3),weight(i))
        if(f!==undefined&&clip.motion){
          const frame=clip.motion[f]
          position.addScaledVector(point(frame,k*4),weight(i))
          twist+=frame[k*4+3]*weight(i)
        }
      }
      position.sub(origin)
      if(f!==undefined&&!clip.motion){
        const phase=f/(clip.count-1)*Math.PI*2,t=j/23
        position.x+=.014*t*t*Math.sin(phase)
        position.z+=.003*t*t*Math.sin(2*phase)
        twist=.07*t*Math.sin(phase)
      }
      return {position,twist}
    }
    let parent=0
    const chain=stations.map(j=>{
      const bone={name:'Lock_'+bones.length,rest:sample(j).position,parent,
        translations:new Float32Array(3*clip.count),rotations:new Float32Array(4*clip.count)}
      parent=bones.push(bone)-1
      return bone
    })
    const pinned=sample(0).position
    for(let f=0;f<clip.count;f++){
      let parentPos=new Vector3(),parentRot=new Quaternion()
      for(let k=0;k<stations.length;k++){
        const bone=chain[k],{position,twist}=sample(stations[k],f)
        // The reduced skeleton moves a broad sheet. Compress the extreme
        // excursions of a loose lock smoothly, leaving small motions intact.
        const d=position.distanceTo(bone.rest)
        if(d)position.lerp(bone.rest,attenuation(d,shiftLimit))
        const from=bone.rest.clone().sub(k?chain[k-1].rest:pinned).normalize()
        const to=position.clone().sub(k?parentPos:pinned).normalize()
        const rotation=new Quaternion()
        if(from.lengthSq()&&to.lengthSq())rotation.setFromUnitVectors(from,to)
          .premultiply(new Quaternion().setFromAxisAngle(to,twist))
        const angle=rotation.angleTo(identity)
        if(angle)rotation.slerp(identity,attenuation(angle,swingLimit))
        const inverse=parentRot.clone().invert()
        position.clone().sub(parentPos).applyQuaternion(inverse).toArray(bone.translations,3*f)
        const local=inverse.multiply(rotation).normalize()
        if(f&&local.dot(new Quaternion().fromArray(bone.rotations,4*f-4))<0)local.set(-local.x,-local.y,-local.z,-local.w)
        local.toArray(bone.rotations,4*f)
        parentPos=position
        parentRot=rotation
      }
    }
  }
  const bind=skin(clip,centers,first,stations,bones.length,portrait ? .055 : blendRadius)
  if(!portrait)return {bones,bind,clip}
  // No fused surface joins the portrait locks. Keep the two rails and
  // their details bound to one common transform at a given station.
  // Evaluate the continuous field once per station, not per strip vertex.
  const n=centers.length/3
  const shared=bind({positions:centers,lockIds:Uint16Array.from({length:n},(_,i)=>Math.floor(i/N)),
    stations:Uint8Array.from({length:n},(_,i)=>i%N)})
  return {bones,clip,bind({lockIds,stations}){
    const joints=new Uint8Array(lockIds.length*4),weights=new Uint8Array(joints.length)
    for(let i=0;i<lockIds.length;i++){
      const k=(lockIds[i]*N+stations[i])*4
      for(let j=0;j<4;j++){
        joints[i*4+j]=shared.joints[k+j]
        weights[i*4+j]=shared.weights[k+j]
      }
    }
    return {joints,weights}
  }}
}

function skin(clip,centers,first,stations,jointCount,radius){
  // Detect pinned stations before merging lock influences.
  const active=new Uint8Array(first.length*N).fill(clip.motion?0:1)
  if(clip.motion)for(const frame of clip.motion)for(let j=0;j<active.length;j++){
    const k=4*j
    if(frame[k]||frame[k+1]||frame[k+2]||frame[k+3])active[j]=1
  }
  // A vertex on the reconstructed volume can be equally close to an
  // immobile root and a completely different moving tip. Blend the skin
  // field in space before selecting four influences, for both the core
  // and the contour. This is a bake-only step.
  const anchors=new Uint8Array(active.length),other=new Uint8Array(active.length)
  const blend=new Float32Array(active.length)
  for(let i=0;i<active.length;i++){
    if(!active[i])continue
    const j=i%N,a=first[Math.floor(i/N)],k=stations.findIndex(st=>st>=j)
    const hi=stations[k],lo=k?stations[k-1]:3
    anchors[i]=k?a+k-1:0
    other[i]=a+k
    blend[i]=Math.max(0,(j-lo)/(hi-lo))
  }
  return function bind({lockIds,stations:knots,positions,streaks}){
    const joints=new Uint8Array(lockIds.length*4),weights=new Uint8Array(joints.length)
    const votes=new Float64Array(jointCount)
    for(let i=0;i<lockIds.length;i++){
      const at=lockIds[i]*N+knots[i],base=4*i
      if(!positions){
        const w=Math.round(255*blend[at])
        if(w<255)joints[base]=anchors[at]
        if(w)joints[base+1]=other[at]
        weights[base]=255-w
        weights[base+1]=w
        continue
      }
      // The contour keeps its own authored pins. The fused volume has
      // no unique lock, so it only receives the continuous spatial field.
      if(!streaks&&(!knots[i]||!active[at])){weights[base]=255;continue}
      votes.fill(0)
      const x=positions[i*3],y=positions[i*3+1],z=positions[i*3+2]
      for(let j=0;j<active.length;j++){
        const k=3*j,dx=x-centers[k],dy=y-centers[k+1],dz=z-centers[k+2]
        const distance=dx*dx+dy*dy+dz*dz
        const falloff=1-distance/(radius*radius)
        if(falloff<=0)continue
        const weight=falloff**3
        votes[anchors[j]]+=weight*(1-blend[j])
        votes[other[j]]+=weight*blend[j]
      }
      if(!streaks){
        // Fade into a pinned contour over five knots. This prevents a
        // jump when the first freely moving row spans a narrow strip.
        let free=1
        for(let j=1;j<5;j++){
          if(knots[i]<=j||!active[at-j]||(knots[i]+j<N&&!active[at+j])){free=j/5;break}
        }
        if(free<1)votes[0]+=votes.reduce((a,b)=>a+b,0)*(1/free-1)
      }
      const order=Array.from(votes.keys()).sort((a,b)=>votes[b]-votes[a])
      // A weight should approach zero when another joint displaces it
      // from the top four. Leave rounding error on the strongest joint.
      const floor=votes[order[4]]??0
      const top=order.slice(0,4),total=top.reduce((s,id)=>s+votes[id]-floor,0)
      if(!total){weights[base]=255;continue}
      let left=255
      for(let n=top.length-1;n>=0;n--){
        const id=top[n],w=n?Math.round(255*(votes[id]-floor)/total):left
        if(w)joints[base+n]=id
        weights[base+n]=w
        left-=w
      }
    }
    return {joints,weights}
  }
}
