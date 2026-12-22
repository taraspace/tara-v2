// Preview only. Work in the already posed frame so a fitted or imported
// character keeps its own sculpt, knee pole and authored toe rotations.
import {Matrix4,Quaternion,Vector3} from 'three'
import {clamp,normals,smooth} from '../math/mesh.js'

const up=new Vector3(0,1,0)
const rise=.058,advance=.038,pitch=8*Math.PI/180
const align=(a,b)=>new Quaternion().setFromUnitVectors(a.normalize(),b.normalize())

function bindLeg(body,skin,side){
  const {jointNames,parents,anchor}=body
  const {jointIds,weights,offsets}=skin
  const sign=side==='left'?1:-1
  const bone=name=>jointNames.indexOf(name+(sign>0?'_l':'_r'))
  const thigh=bone('thigh'),calf=bone('calf'),foot=bone('foot'),ball=bone('ball')
  const part=new Uint8Array(jointNames.length)
  for(let i=0;i<part.length;i++){
    part[i]=i===thigh?1:i===calf?2:i===foot?3:part[parents[i]]
  }
  // All twist and corrective joints inherit the motion of their segment.
  // Collapse repeated weights once. Fade cross-pelvis influences at the
  // midline to keep the supporting leg completely at rest.
  const samples=[]
  for(let i=0;i<anchor.length/3;i++){
    const fade=smooth(0,.022,sign*anchor[3*i])
    if(!fade)continue
    let a=0,b=0,c=0
    for(let j=offsets[i];j<offsets[i+1];j++){
      const link=part[jointIds[j]]
      if(link===1)a+=weights[j]
      if(link===2)b+=weights[j]
      if(link===3)c+=weights[j]
    }
    if(a+b+c>0)samples.push(3*i,a*fade,b*fade,c*fade)
  }
  return {thigh,calf,foot,ball,part,samples:Float32Array.from(samples)}
}

function solve(leg,joints,amount){
  const at=i=>new Vector3().fromArray(joints,i*3)
  const hip=at(leg.thigh),knee=at(leg.calf),ankle=at(leg.foot)
  const upper=knee.clone().sub(hip),lower=ankle.clone().sub(knee)
  const a=upper.length(),b=lower.length()
  const forward=at(leg.ball).sub(ankle).setY(0)
  if(forward.lengthSq()<1e-8)forward.set(0,0,1)
  forward.normalize()
  const pole=upper.clone().projectOnPlane(ankle.clone().sub(hip).normalize())
  const bend=pole.length()
  // The knee excursion near full extension grows with sqrt(ankle rise).
  // Ease the ankle quadratically there, and preserve bent poses' timing.
  const t=amount*amount+smooth(0,.12,bend)*amount*(1-amount)
  const scale=clamp((a+b)/.835,.84,1.12)
  const target=ankle.clone().addScaledVector(up,rise*t*scale).addScaledVector(forward,advance*t*scale)
  const axis=target.clone().sub(hip)
  const reach=clamp(axis.length(),Math.abs(a-b)+1e-6,a+b)
  axis.normalize()
  target.copy(hip).addScaledVector(axis,reach)
  const along=(a*a-b*b+reach*reach)/(2*reach)
  const radius=Math.sqrt(Math.max(0,a*a-along*along))

  // A nearly straight knee has a poorly determined bend plane. Carry the
  // old pole at the start and progressively steer new bend toward the toes.
  const aim=forward.clone().projectOnPlane(axis).normalize()
  pole.projectOnPlane(axis)
  if(pole.lengthSq()<1e-12)pole.copy(aim)
  else{
    pole.normalize()
    const angle=Math.atan2(axis.dot(new Vector3().crossVectors(pole,aim)),pole.dot(aim))
    const steer=clamp(1-bend/Math.max(1e-6,radius),0,1)*smooth(.12,.03,bend)
    pole.applyAxisAngle(axis,angle*steer)
  }
  const joint=hip.clone().addScaledVector(axis,along).addScaledVector(pole,radius)
  function transform(from,to,turn){
    const matrix=new Matrix4().makeRotationFromQuaternion(turn)
    matrix.setPosition(to.clone().sub(from.clone().applyQuaternion(turn)))
    return {matrix,turn}
  }
  const point=new Quaternion().setFromAxisAngle(new Vector3().crossVectors(up,forward),t*pitch)
  return [null,transform(hip,hip,align(upper,joint.clone().sub(hip))),
    transform(knee,joint,align(lower,target.clone().sub(joint))),transform(ankle,target,point)]
}

// Output buffers live until the next call. Always sample from the original
// editor pose, including on reversals. Zero returns that exact pose.
export function createLegLift(body,model){
  const legs={}
  const positions=model.positions.slice(),joints=model.joints.slice()
  const rotations=model.rotations.slice(),shading=model.normals.slice()
  const v=new Vector3(),start=new Vector3(),delta=new Vector3(),q=new Quaternion()
  return function lift(source,side,amount){
    if(!(amount>0))return source
    if(side!=='left'&&side!=='right')throw new RangeError('Choose one foot to lift')
    const leg=legs[side]??=bindLeg(body,model.skin,side)
    const transforms=solve(leg,source.joints,Math.min(amount,1))
    positions.set(source.positions)
    joints.set(source.joints)
    rotations.set(source.rotations)
    for(const [i,link] of leg.part.entries()){
      if(!link)continue
      const {matrix,turn}=transforms[link]
      v.fromArray(source.joints,3*i).applyMatrix4(matrix).toArray(joints,3*i)
      q.fromArray(source.rotations,4*i).premultiply(turn).normalize().toArray(rotations,4*i)
    }
    const samples=leg.samples
    for(let i=0;i<samples.length;i+=4){
      const k=samples[i]
      start.fromArray(source.positions,k)
      v.copy(start)
      for(let j=1;j<=3;j++){
        const w=samples[i+j]
        if(!w)continue
        delta.copy(start).applyMatrix4(transforms[j].matrix).sub(start)
        v.addScaledVector(delta,w)
      }
      v.toArray(positions,k)
    }
    normals(positions,body.triangles,shading)
    return {...source,positions,joints,rotations,normals:shading,skinMatrices:null,localTRS:null}
  }
}
