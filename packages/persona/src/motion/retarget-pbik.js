// Position-based full body IK for the preview rig.
// Units here are centimetres. PBIK does not scale out of these equations.
import {Quaternion,Vector3} from 'three'
import {profile} from './retarget-data.js'

const f=Math.fround, Z=new Vector3(0,0,1)
const maxStep=f(profile.maxAngle*f(Math.PI/180))
const relax=profile.relaxation
const v=()=>new Vector3()
const q=()=>new Quaternion()

// Apply a clamped spin (one half omega times q). The joint normalizes
// both rotations after adding the pushes and the hinge correction.
function rotate(body,omega,k){
  if(body.locked)return
  const size=f(Math.abs(k)*omega.length())
  k*=size>maxStep?f(maxStep/size)*0.5:0.5
  const a=omega.x*k,b=omega.y*k,c=omega.z*k,{x,y,z,w}=body.rotation
  body.rotation.set(x+a*w+b*z-c*y, y+b*w+c*x-a*z, z+c*w+a*y-b*x, w-a*x-b*y-c*z)
}

// RotateVector uses v + 2*w*(q × v) + 2*q × (q × v). For non-unit
// quaternions this differs from q v q* by (1-|q|²)v. During a pin
// correction q is briefly non-unit, and the local frame and our
// world frame differ by -90° around X. Transform that term as well.
function pinOffset(out,local,rotation){
  out.copy(local).applyQuaternion(rotation)
  const residual=1-rotation.lengthSq()
  out.y+=(local.z-local.y)*residual
  out.z-=(local.y+local.z)*residual
  return out
}

export function createFBIK(byName){
  const bodies=profile.order.map(name=>{
    const bone=byName[name]
    const result={
      bone,children:[],rotation:q(),invInput:q(),center:v(),local:v(),
      free:f(1-(profile.stiffness[name]??0)),weight:0,torque:0,sub:false,locked:false,
    }
    bone.body=result
    return result
  })
  // Only the paths from each effector to the solve root contribute mass.
  // At the pelvis and top spine, preserve the source bone order.
  const pins=profile.pins.map(names=>{
    const chain=names.map(n=>byName[n]),end=chain.at(-1)
    const body=end.parent.body
    for(let i=0;i<chain.length-1;i++)chain[i].body.sub=true
    end.effector=true
    return {end,body,root:chain[0].body,hinge:chain[1].body,local:v()}
  })
  for(const b of Object.values(byName)){
    if(b.parent?.body&&(b.body||b.effector))b.parent.body.children.push(b)
  }
  const joints=[]
  for(const b of bodies){
    const a=b.bone.parent?.body
    if(!a)continue
    const hinge=profile.hinges[b.bone.name]
    joints.push({
      a,b,localA:v(),axis:hinge?Z.clone().applyQuaternion(b.bone.refQ):null
    })
  }

  // Recompute the input centroids, weights and pin locations every frame.
  // InitialRotation of a rigid body is its incoming FK orientation. A
  // joint's original hinge axis is set once, from the target bind pose.
  function initialize(){
    for(const b of bodies){
      const {bone,children,center}=b
      center.copy(bone.worldT)
      let mass=0
      for(let i=0;i<children.length;i++){
        const point=children[i].worldT
        center.add(point)
        mass=f(mass+bone.worldT.distanceTo(point))
      }
      center.multiplyScalar(f(1/(children.length+1)))
      b.rotation.copy(bone.worldQ)
      b.invInput.copy(b.rotation).conjugate()
      b.local.subVectors(bone.worldT,center).applyQuaternion(b.invInput)
      b.weight=f(1/Math.max(.5,f(f(mass*profile.mass)*100)))
      b.torque=f(f(b.weight*b.free)*relax)
    }
    for(const {a,b,localA} of joints)localA.subVectors(b.bone.worldT,a.center).applyQuaternion(a.invInput)
    for(const {end,body,local,root,hinge} of pins){
      local.subVectors(end.worldT,body.center).applyQuaternion(body.invInput)
      // A single preferred angle per chain. The two input local rotations
      // agree here, before any solve, so the existing bend delta is zero.
      const d0=f(root.center.distanceTo(end.worldT)), d1=f(root.center.distanceTo(end.goalT))
      if(d0>1e-8&&d1<d0){
        const x=f(f(f(d0-d1)/d0)-1)
        const amount=f(Math.sqrt(f(1-f(x*x))))
        const angle=profile.hinges[hinge.bone.name]*Math.PI/180*amount
        hinge.rotation.multiply(delta.setFromAxisAngle(Z,angle)).normalize()
      }
    }
  }

  const va=v(), vb=v(), error=v(), push=v(), velocity=v(), ax=v(), bx=v(), delta=q()
  function unStretch(amount){
    for(let k=joints.length-1;k>=0;k--){
      const {a,b,localA}=joints[k]
      va.copy(localA).applyQuaternion(a.rotation).add(a.center)
      vb.copy(b.local).applyQuaternion(b.rotation).add(b.center)
      b.center.addScaledVector(va.sub(vb),amount)
    }
  }
  function pin({body,end,local}){
    pinOffset(va,local,body.rotation)
    error.subVectors(end.goalT,vb.addVectors(va,body.center))
    rotate(body,velocity.crossVectors(va,error),body.torque)
    // The second correction uses the new (as yet unnormalized) rotation.
    pinOffset(va,local,body.rotation).add(body.center)
    body.center.addScaledVector(error.subVectors(end.goalT,va),relax)
  }
  function correctHinge({a,b,axis},final){
    ax.copy(axis).applyQuaternion(delta.multiplyQuaternions(a.rotation,a.invInput))
    bx.copy(axis).applyQuaternion(delta.multiplyQuaternions(b.rotation,b.invInput))
    if(final){
      // Non-unit-safe FindBetweenVectors. Unit vectors cannot be assumed
      // inside the iteration, only in this final exact alignment pass.
      const norm=Math.sqrt(bx.lengthSq()*ax.lengthSq())
      const w=norm+bx.dot(ax)
      if(w>norm*1e-6){
        push.crossVectors(bx,ax)
        delta.set(push.x,push.y,push.z,w).normalize()
      }else{
        if(Math.abs(bx.x)>Math.abs(bx.y))delta.set(-bx.z,0,bx.x,0)
        else delta.set(0,-bx.z,bx.y,0)
        delta.normalize()
      }
      b.rotation.premultiply(delta)
      return
    }
    push.crossVectors(ax,bx)
    const size=f(push.length())
    if(size<=1e-8)return
    const inv=f(1/size), length2=f(push.lengthSq()*inv*inv)
    if(length2<1e-4)return
    push.multiplyScalar(inv*f(size/length2))
    rotate(a,push,a.free)
    rotate(b,push,-b.free)
  }
  function joint(c){
    const {a,b,localA}=c
    if(a.locked&&b.locked)return
    pinOffset(va,localA,a.rotation)
    pinOffset(vb,b.local,b.rotation)
    error.addVectors(b.center,vb).sub(push.addVectors(a.center,va))
    const size=f(error.length())
    // Compute the direction and length separately with float scalars.
    const mag=size>1e-8?f(1/size)*f(size*f(1/f(a.weight+b.weight))):0
    const ka=mag*a.weight, kb=-mag*b.weight
    rotate(a,velocity.crossVectors(va,error),ka*a.torque)
    rotate(b,velocity.crossVectors(vb,error),kb*b.torque)
    if(c.axis)correctHinge(c,false)
    if(!a.locked)a.center.addScaledVector(error,ka*relax)
    if(!b.locked)b.center.addScaledVector(error,kb*relax)
    a.rotation.normalize()
    b.rotation.normalize()
  }
  function pass(iterations,sub){
    for(const b of bodies)b.locked=sub&&!b.sub
    for(let i=1;i<=iterations;i++){
      for(let k=0;k<pins.length;k++)pin(pins[k])
      for(let k=0;k<joints.length;k++)joint(joints[k])
      if(i===iterations){
        for(let k=joints.length-1;k>=0;k--){
          const c=joints[k]
          if(c.axis&&!c.b.locked)correctHinge(c,true)
        }
      }
      unStretch(Math.min(1,f(i/(iterations*.5))))
    }
  }
  return function solve(){
    initialize()
    unStretch(1)
    pass(profile.subIterations,true)
    pass(profile.iterations,false)
    for(const {bone,center,local,rotation} of bodies){
      bone.worldQ.copy(rotation)
      bone.worldT.copy(local).applyQuaternion(rotation).add(center)
    }
    // No solved descendants past these four effectors. Other local
    // channels inherit their parents' solved motion in createPoser().
    for(const {end} of pins){
      end.worldQ.copy(end.goalQ)
      end.worldT.copy(end.offset).applyQuaternion(end.parent.worldQ).add(end.parent.worldT)
    }
  }
}
