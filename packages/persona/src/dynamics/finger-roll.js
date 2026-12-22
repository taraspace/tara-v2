import {Quaternion,Vector3} from 'three'
import {at,clamp,smooth} from './contact.js'

// Complement the existing tip spheres when a hand rolls onto the opposite
// arm. Keep the same units, 4 mm travel budget and fingertip count.
export function rollFingerPads(frame,ids,regions,compliance,pressure){
  if(!(compliance>0))return
  const {positions:p,joints,rotations}=frame
  const v=new Vector3(),delta=new Vector3(),offset=new Vector3()
  const q=new Quaternion()
  for(const side of ['l','r']){
    const wrist=at(joints,ids['hand_'+side])
    const candidates=[]
    for(const i of regions.arms){
      if(ids.side[i]!==side&&v.fromArray(p,i*3).distanceToSquared(wrist)<.245**2)candidates.push(i)
    }
    if(!candidates.length)continue
    const pads=[]
    // The thumb has a different opposition axis. Leave it to tip contact.
    for(const digit of ['index','middle','ring','pinky']){
      const indices=[1,2,3].map(n=>ids[digit+'_0'+n+'_'+side])
      if(!indices.every(Number.isInteger))continue
      const [base,pip,dip]=indices.map(i=>at(joints,i))
      const tip=dip.clone().lerp(pip,-.42)
      const proximal=clamp(base.distanceTo(pip)*.24,.006,.011)
      const nodes=[base,pip,dip,tip],radii=[proximal,(proximal+.0085)*.5,.0085,.0085]
      const normals=indices.map(i=>new Vector3(0,side==='l'?1:-1,0)
        .applyQuaternion(q.fromArray(rotations,4*i)))
      normals.push(normals[2])
      for(let k=0;k<3;k++){
        const a=nodes[k],axis=nodes[k+1].clone().sub(a),length=axis.length()
        if(length<1e-6)continue
        pads.push({a,axis:axis.normalize(),length,r0:radii[k],r1:radii[k+1],n0:normals[k],n1:normals[k+1]})
      }
    }
    for(const i of candidates){
      const k=3*i,used=pressure[i]*.004
      if(used>=.004)continue
      v.fromArray(p,k)
      let weight=0,peak=used
      offset.set(0,0,0)
      for(const {a,axis,length,r0,r1,n0,n1} of pads){
        delta.subVectors(v,a)
        const t=clamp(delta.dot(axis)/length),radius=r0+(r1-r0)*t
        delta.addScaledVector(axis,-t*length)
        const d=delta.length()
        if(d>=radius||d<1e-8)continue
        delta.multiplyScalar(1/d)
        const facing=(1-t)*delta.dot(n0)+t*delta.dot(n1)
        const amount=Math.min(.004,(radius-d+used)*.65*compliance)*smooth(facing*2)
        if(amount<=used)continue
        // Blend directions across a bend, but do not sum the depth of
        // adjacent capsules or charge a tip already handled by handContact.
        const w=(amount-used)**2
        offset.addScaledVector(delta,w)
        weight+=w
        peak=Math.max(peak,amount)
      }
      if(!weight)continue
      v.addScaledVector(offset,(peak-used)/weight).toArray(p,k)
      pressure[i]=peak/.004
    }
  }
}
