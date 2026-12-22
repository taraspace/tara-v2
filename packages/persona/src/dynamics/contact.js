import {Vector3} from 'three'

export const clamp=(x,lo=0,hi=1)=>Math.max(lo,Math.min(hi,x))
export const at=(p,i)=>new Vector3().fromArray(p,i*3)
export const smooth=x=>{x=clamp(x);return x*x*(3-2*x)}
const offset=(p,k,v,d)=>{p[k]+=v.x*d;p[k+1]+=v.y*d;p[k+2]+=v.z*d}

export const segments={torso:['pelvis','spine_05'],neck:['neck_01','head']}
for(const side of ['l','r']){
  for(const [name,a,b] of [['thigh','thigh','calf'],['calf','calf','foot'],['foot','foot','ball'],
    ['upperarm','upperarm','lowerarm'],['forearm','lowerarm','hand'],['palm','hand','middle_01']]){
    segments[name+'_'+side]=[a+'_'+side,b+'_'+side]
  }
  for(const name of ['thumb','index','middle','ring','pinky'])segments[name+'_'+side]=[name+'_01_'+side,name+'_03_'+side]
}
export function zone(name){
  if(/toe|^foot|^ball/.test(name))return 'feet'
  if(/^(hand|thumb|index|ring|middle|pinky|wrist)/.test(name))return 'hands'
  if(/arm|elbow/.test(name))return 'arms'
  if(/thigh|calf|knee/.test(name))return 'legs'
  return 'torso'
}
export function segmentFrame(key,ids,joints){
  const [a,b]=segments[key]
  const start=at(joints,ids[a]),axis=at(joints,ids[b]).sub(start)
  const length=axis.length()
  return {start,axis:axis.normalize(),length}
}
export function nearestSegment(point,ids,joints,allowed){
  let best=Infinity,result
  for(const key of Object.keys(segments)){
    if(allowed&&key!==allowed)continue
    const {start,axis,length}=segmentFrame(key,ids,joints)
    const t=clamp(point.clone().sub(start).dot(axis)/length,0,1)
    const d=point.distanceTo(start.addScaledVector(axis,t*length))
    if(d<best){best=d;result={key,t}}
  }
  return result
}

// Finger-pad proxies against the opposing skin. Split small overlaps between
// compliant surfaces. Large intersections need a new pose, not deeper dents.
export function handContact(frame,regions,ids,compliance,pressure){
  const j=frame.joints,p=frame.positions
  const delta=new Vector3(),n=new Vector3()
  let count=0,maxOverlap=0
  for(const side of ['l','r']){
    const palm=at(j,ids['hand_'+side])
    const candidates=[]
    for(const group of ['torso','arms','legs','hands'])for(const i of regions[group]){
      if((group==='arms'||group==='hands')&&ids.side[i]===side)continue
      if(delta.fromArray(p,i*3).distanceToSquared(palm)<.245**2)candidates.push(i)
    }
    if(!candidates.length)continue
    for(const name of ['thumb','index','middle','ring','pinky']){
      const pos=at(j,ids[name+'_03_'+side]),prev=at(j,ids[name+'_02_'+side])
      pos.addScaledVector(pos.clone().sub(prev),.42)
      const radius=name==='thumb'?.011:.0085
      let deepest=0
      for(const i of candidates){
        const k=i*3
        delta.fromArray(p,k).sub(pos)
        const d=delta.length()
        if(d>=radius)continue
        const amount=Math.min(.004,(radius-d)*.65*compliance)
        offset(p,k,delta.normalize(),amount)
        pressure[i]=Math.max(pressure[i],amount/.004)
        if(amount>deepest){n.copy(delta);deepest=amount;maxOverlap=Math.max(maxOverlap,radius-d)}
      }
      if(!deepest)continue
      count++
      for(const i of regions.hands){
        if(ids.side[i]!==side)continue
        delta.fromArray(p,i*3).sub(pos)
        const w=smooth(1-delta.length()/(2*radius))*smooth(delta.dot(n)/radius+.45)
        offset(p,i*3,n,-deepest*.54*w)
        pressure[i]=Math.max(pressure[i],w)
      }
    }
  }
  return {count,maxOverlap}
}
