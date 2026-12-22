import {Vector3} from 'three'
import {clamp,smooth} from './contact.js'

// The pick is a point in posed model space, not a vertex to follow.
// Reuse exactly the same disc for the guide and for offline samples.
export function supportDisc(tool){
  const center=new Vector3().fromArray(tool.point)
  const axis=new Vector3().fromArray(tool.inward).normalize()
  if(tool.mode==='floor'||tool.mode==='level')axis.set(0,1,0)
  if(tool.mode==='wall'){
    if(Math.abs(axis.x)>Math.abs(axis.z))axis.set(Math.sign(axis.x),0,0)
    else axis.set(0,0,axis.z>0?1:-1)
  }
  if(tool.mode==='floor')center.y=0
  else center.addScaledVector(axis,tool.offset*.001)
  return {center,axis,radius:tool.radius*.001}
}

// A broad, one-sided load, evaluated after the smaller pressure tools.
// Do not move joints or turn a deep crossing into a flattened limb.
export function supportField(frame,tool,ids,softness){
  const {center,axis,radius}=supportDisc(tool)
  const delta=new Vector3(),points=[],limit=.008
  const reach=(radius+.032)**2
  for(let i=0,k=0;k<frame.positions.length;i++,k+=3){
    if(delta.fromArray(frame.positions,k).distanceToSquared(center)>reach)continue
    if(softness(ids.zone[i])>0)points.push(i)
  }
  if(!points.length)return null
  function apply(p,k,compliance,weight,normals){
    delta.fromArray(p,k).sub(center)
    const depth=-delta.dot(axis)
    if(depth<=0||depth>=.032)return 0
    const r=delta.addScaledVector(axis,depth).length()/radius
    if(r>=1)return 0
    const facing=-delta.fromArray(normals,k).dot(axis)
    const w=smooth(facing*2)*smooth((1-r)*4)*smooth((.032-depth)/.020)
    const d=w*Math.min(depth,limit*compliance,limit)
    if(!d)return 0
    p[k]+=axis.x*d;p[k+1]+=axis.y*d;p[k+2]+=axis.z*d
    return d/limit
  }
  return {points,refine:false,limit,coordinate:i=>softness(ids.zone[i]),apply}
}
