import {Quaternion,Vector3} from 'three'
import {smooth} from '../math/mesh.js'

// The outer toe lies lower than its neighbour in the fitted bind. During
// extension the pads can pass through one another before the rays diverge.
// Resolve this short interval along the posed transverse axis of the foot.
// Keep the keyed joint rotations unchanged.
export function createToeContact(data,sign){
  const {anchor,jointNames,offsets,jointIds,weights}=data
  const joint=jointNames.indexOf('ball'+(sign>0?'_l':'_r'))
  const small=[],adjacent=[],target=[]
  for(let k=0;k<anchor.length;k+=3){
    const x=anchor[k]*sign,y=anchor[k+1],z=anchor[k+2]
    if(x<.177||y>.038||z<.128)continue
    const v=k/3
    let w=0
    for(let j=offsets[v];j<offsets[v+1];j++){
      if(jointNames[jointIds[j]].startsWith('littletoe_'))w+=weights[j]
    }
    if(w>.001)target.push([k,smooth(.128,.142,z)*smooth(.001,.72,w)])
    if(z<.138||z>.166||y>.027)continue
    if(w>.66&&x<.207)small.push(k)
    if(x>.187&&jointNames[jointIds[offsets[v]]].startsWith('ringtoe_'))adjacent.push(k)
  }
  const q=new Quaternion(),axis=new Vector3()
  return function resolve(out,controls){
    const pressure=Math.max(controls.littletoeMtp,-controls.littletoeIp,-.22*controls.toeCurl)
    if(pressure<=0)return
    q.fromArray(out.rotations,4*joint)
    axis.set(0,0,-sign).applyQuaternion(q)
    const p=out.positions
    let gap=0
    for(const i of small)for(const j of adjacent){
      const x=p[i]-p[j],y=p[i+1]-p[j+1],z=p[i+2]-p[j+2]
      const normal=x*axis.x+y*axis.y+z*axis.z
      if(normal>.00036)continue
      const lateral=x*x+y*y+z*z-normal*normal
      gap=Math.max(gap,.00036-normal-112*lateral)
    }
    if(!gap)return
    const amount=Math.min(.00195,gap)*smooth(0,3,pressure)
    for(const [k,w] of target){
      p[k]+=w*amount*axis.x;p[k+1]+=w*amount*axis.y;p[k+2]+=w*amount*axis.z
    }
  }
}
