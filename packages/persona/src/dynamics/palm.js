import {Vector3} from 'three'
import {at,clamp,smooth} from './contact.js'

// The same wrist and knuckle landmarks as the hand chart, in posed metres.
// +z points out of the palm, not out of the back of the hand.
function basis(joints,ids,side){
  const get=name=>at(joints,ids[name+'_'+side])
  const wrist=get('hand'),index=get('index_01'),little=get('pinky_01')
  const y=index.clone().lerp(little,.5).sub(wrist),length=y.length()
  const z=little.sub(index).cross(y).multiplyScalar(side==='l'?1:-1)
  if(!(length>.001&&z.lengthSq()>1e-12))return
  y.normalize();z.normalize()
  const x=y.clone().cross(z),v=new Vector3()
  return {wrist,length,z,local(p,i,out){
    v.fromArray(p,3*i).sub(wrist)
    return out.set(v.dot(x),v.dot(y),v.dot(z))
  }}
}

// Bind once in the open hand. Curled fingers must never become palm samples.
function bind(body,model,ids,regions,side){
  const rest=basis(model.restJoints,ids,side)
  if(!rest)return
  const vertices=new Map(),faces=[],arm=[]
  for(const i of regions.arms)if(ids.side[i]!==side)arm.push(i)
  for(const i of regions.hands){
    if(ids.side[i]!==side)continue
    const joint=body.jointNames[model.skin.jointIds[model.skin.offsets[i]]]
    if(!/^(hand_|thumb_01_)|_(metacarpal|palm)_/.test(joint))continue
    const v=rest.local(model.restPositions,i,new Vector3())
    if(v.y>=0&&v.y<1.12*rest.length&&v.z>0)vertices.set(i,v)
  }
  const t=body.triangles
  for(let k=0;k<t.length;k+=3){
    const a=vertices.get(t[k])
    if(!a)continue
    const b=vertices.get(t[k+1]),c=vertices.get(t[k+2])
    if(b&&c)faces.push([a,b,c])
  }
  if(!faces.length)return
  const q=new Vector3(),candidates=[]
  // Bin projected faces in a small grid so each arm sample only checks
  // nearby triangles. Clamping extra-wide palms into edge cells is safe.
  const bins=Array.from({length:16*16},()=>[])
  const cell=t=>Math.floor(15*clamp(t))
  return (frame,softness,pressure)=>{
    const axis=basis(frame.joints,ids,side)
    if(!axis)return
    const p=frame.positions,r2=(axis.length*1.5)**2
    candidates.length=0
    for(const i of arm){
      if(q.fromArray(p,i*3).distanceToSquared(axis.wrist)<r2)candidates.push(i)
    }
    if(!candidates.length)return
    for(const [i,v] of vertices)axis.local(p,i,v)
    for(const bin of bins)bin.length=0
    const col=x=>cell(.5+x/(axis.length*1.4)),row=y=>cell(y/axis.length)
    for(const face of faces){
      const [a,b,c]=face
      const from=col(Math.min(a.x,b.x,c.x)),to=col(Math.max(a.x,b.x,c.x))
      const end=row(Math.max(a.y,b.y,c.y))
      for(let j=row(Math.min(a.y,b.y,c.y));j<=end;j++){
        for(let k=from;k<=to;k++)bins[16*j+k].push(face)
      }
    }
    for(const i of candidates){
      axis.local(p,i,q)
      if(q.z<=0||q.y<=0||q.y>axis.length*1.2)continue
      // Intersect a line through the arm vertex with the actual posed
      // triangles. Use the outer envelope once, even on a shared edge.
      let depth=0
      for(const [a,b,c] of bins[16*row(q.y)+col(q.x)]){
        if(q.x<Math.min(a.x,b.x,c.x)||q.x>Math.max(a.x,b.x,c.x)||
           q.y<Math.min(a.y,b.y,c.y)||q.y>Math.max(a.y,b.y,c.y))continue
        const bx=b.x-a.x,by=b.y-a.y,cx=c.x-a.x,cy=c.y-a.y
        const det=bx*cy-by*cx
        if(det<=1e-12)continue
        const dx=q.x-a.x,dy=q.y-a.y,u=(dx*cy-dy*cx)/det,v=(dy*bx-dx*by)/det
        if(u< -1e-6||v< -1e-6||u+v>1.000001)continue
        depth=Math.max(depth,a.z+(b.z-a.z)*u+(c.z-a.z)*v-q.z)
      }
      // Limit shallow contacts; a deep crossing is a posing problem.
      // Don't add a second dent where a finger already moved the surface.
      const fade=smooth((.012-depth)/.006)*smooth(q.z/.004)
      const move=Math.min(.004,depth*clamp(softness))*fade
      const extra=move-.004*pressure[i]
      if(extra<=0)continue
      q.fromArray(p,3*i).addScaledVector(axis.z,extra).toArray(p,3*i)
      pressure[i]=move/.004
    }
  }
}

export function createPalmContact(body,model,ids,regions){
  const patches=['l','r'].map(side=>bind(body,model,ids,regions,side)).filter(Boolean)
  return (frame,softness,pressure)=>{
    for(const apply of patches)apply(frame,softness,pressure)
  }
}
