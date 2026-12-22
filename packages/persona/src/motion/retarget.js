// Retarget bind-relative local motion onto a fitted character.
import {Quaternion,Vector3} from 'three'
import {profile} from './retarget-data.js'
import {createFBIK} from './retarget-pbik.js'

const q=()=>new Quaternion(),v=()=>new Vector3(),f=Math.fround

// Normalize each joint’s distance along the chain by its total length.
function parameters(chain,key){
  const lengths=[0]
  if(chain.length===1)return [1]
  for(let i=1;i<chain.length;i++)
    lengths.push(f(lengths[i-1]+f(chain[i][key].distanceTo(chain[i-1][key]))))
  const total=lengths.at(-1)
  if(!(total>1e-4))throw new RangeError('Degenerate retarget chain at '+chain[0].name)
  return lengths.map(d=>f(d/total))
}

function fastLerp(out,a,b,t){
  if(!t)return out.copy(a)
  const k=a.dot(b)<0?t-1:1-t
  return out.set(k*a.x+t*b.x,k*a.y+t*b.y,k*a.z+t*b.z,k*a.w+t*b.w).normalize()
}

function prepareChain(chain){
  const src=parameters(chain,'sourceBindT'),dst=parameters(chain,'refT'),last=src.length-1
  const pairs=chain.map((bone,i)=>{
    // Cache the two source bones and both static factors of the FK decoder.
    const p=dst[i]
    let lo=0,hi=0,alpha=0
    if(p>1-1e-4){lo=hi=last}
    else if(p>=1e-4){
      hi=src.findIndex(s=>s>p)
      lo=hi-1
      alpha=(p-src[lo])/(src[hi]-src[lo])
    }
    const a=chain[lo],b=chain[hi]
    const offset=fastLerp(q(),a.sourceBindQ,b.sourceBindQ,alpha).conjugate().multiply(bone.refQ)
    return {bone,a,b,alpha,offset}
  })
  const parent=chain[0].parent
  const alignment=parent?parent.refQ.clone().conjugate().multiply(parent.sourceBindQ):q()
  return {parent,alignment,pairs}
}

function prepareSkeleton(body,rest){
  const {joints,rotations}=rest
  const byName=Object.create(null),count=body.jointNames.length
  if(joints.length!==count*3||rotations.length!==count*4||
    body.jointBase?.length!==count*3||body.jointRotation?.length!==count*4)
    throw new RangeError('Retarget skeleton dimensions')
  const bones=profile.source.map(([name,parentName])=>{
    const parent=byName[parentName]
    const i=body.jointNames.indexOf(name)
    if(i<0||body.parents[i]!== (parent?.i??-1))throw new RangeError('Invalid retarget hierarchy at '+name)
    // The body model already contains world-space neutral joints in cm.
    const sourceBindT=v().fromArray(body.jointBase,3*i)
    const sourceBindQ=q().fromArray(body.jointRotation,4*i).normalize()
    const sourceOffset=sourceBindT.clone(),sourceLocal=sourceBindQ.clone()
    const refT=v().fromArray(joints,3*i).multiplyScalar(100)
    const refQ=q().fromArray(rotations,4*i).normalize()
    const invRefQ=refQ.clone().conjugate(), invLocal=invRefQ.clone(), offset=refT.clone()
    if(parent){
      const inverse=parent.sourceBindQ.clone().conjugate()
      sourceOffset.sub(parent.sourceBindT).applyQuaternion(inverse)
      sourceLocal.premultiply(inverse)
      invLocal.multiply(parent.refQ)
      offset.sub(parent.refT).applyQuaternion(parent.invRefQ)
    }
    return byName[name]={
      i,name,parent,invRefQ,invLocal,offset,refT,refQ,sourceBindT,sourceBindQ,sourceOffset,sourceLocal,
      sourceQ:q(),sourceT:v(),worldQ:q(),worldT:v(),local:q(),body:null,effector:false
    }
  })
  return {bones,byName,count}
}

// The full-body solve shares weight across both legs but a toe pin alone
// can still swivel the heel. Finish the stance analytically in the fitted
// knee plane, keeping both ankles planted without stretching either leg.
function plantedStance(bones,byName){
  const legs=['_l','_r'].map(side=>{
    const hip=byName['thigh'+side],knee=byName['calf'+side]
    const ankle=byName['foot'+side],toe=byName['ball'+side]
    const upper=v().subVectors(knee.refT,hip.refT),lower=v().subVectors(ankle.refT,knee.refT)
    const a=upper.length(),b=lower.length(),line=v().addVectors(upper,lower).normalize()
    const pole=upper.clone().addScaledVector(line,-upper.dot(line))
    if(pole.lengthSq()<1e-9)pole.set(0,0,1)
    return {hip,knee,ankle,toe,upper:upper.normalize(),lower:lower.normalize(),a,b,pole:pole.normalize()}
  })
  const axis=v(),bend=v(),direction=v()
  return ()=>{
    // Lower the whole pose together if the shift exceeds one leg's reach.
    let drop=0
    for(const {hip,ankle,a,b} of legs){
      const {x,y,z}=axis.subVectors(hip.worldT,ankle.refT)
      drop=Math.max(drop,y-Math.sqrt(Math.max(0,(a+b)**2-x*x-z*z)))
    }
    if(drop>0)for(const bone of bones)if(bone.parent)bone.worldT.y-=drop
    for(const {hip,knee,ankle,toe,upper,lower,a,b,pole} of legs){
      axis.subVectors(ankle.refT,hip.worldT)
      const reach=axis.length()
      const along=(a*a-b*b+reach*reach)/(2*reach)
      const height=Math.sqrt(Math.max(0,a*a-along*along))
      axis.multiplyScalar(1/reach)
      bend.copy(pole).addScaledVector(axis,-pole.dot(axis)).normalize()
      knee.worldT.copy(hip.worldT).addScaledVector(axis,along).addScaledVector(bend,height)
      hip.worldQ.setFromUnitVectors(upper,direction.subVectors(knee.worldT,hip.worldT).normalize()).multiply(hip.refQ)
      knee.worldQ.setFromUnitVectors(lower,direction.subVectors(ankle.refT,knee.worldT).normalize()).multiply(knee.refQ)
      ankle.worldT.copy(ankle.refT)
      ankle.worldQ.copy(ankle.refQ)
      toe.worldT.copy(toe.refT)
      toe.worldQ.copy(toe.refQ)
    }
  }
}

// This separate pass exposes intermediate transforms for native solver
// comparisons. All buffers are owned by the pass and reused on each frame.
export function prepareRetargetPass(body,rest){
  const {bones,byName,count}=prepareSkeleton(body,rest)
  const chains=profile.chains.map(names=>prepareChain(names.map(n=>byName[n])))
  const pelvis=byName.pelvis
  if(!(pelvis.refT.y>1e-4&&pelvis.sourceBindT.y>1e-4))
    throw new RangeError('Pelvis must be above the ground')
  const heightRatio=pelvis.refT.y/pelvis.sourceBindT.y
  const hipRotation=pelvis.sourceBindQ.clone().conjugate().multiply(pelvis.refQ)
  const goals=profile.pins.map(names=>{
    const start=byName[names[0]],end=byName[names.at(-1)]
    const sourceLength=f(start.sourceBindT.distanceTo(end.sourceBindT))
    const targetLength=f(start.refT.distanceTo(end.refT))
    if(!(sourceLength>1e-4&&targetLength>1e-4))throw new RangeError('Invalid IK reach at '+end.name)
    end.goalT=v();end.goalQ=q()
    const ratio=targetLength/sourceLength
    const correction=v().subVectors(end.refT,start.refT)
      .addScaledVector(v().subVectors(start.sourceBindT,end.sourceBindT),ratio)
    return {start,end,ratio,correction,rotation:end.sourceBindQ.clone().conjugate().multiply(end.refQ)}
  })
  const solve=createFBIK(byName),plant=plantedStance(bones,byName)
  function ik(){
    solve()
    plant()
  }
  const tmp=q(),align=q()
  function fk(localRotations,localTranslations){
    if(localRotations.length!==4*count||localTranslations.length!==3*count)
      throw new RangeError('Unexpected preview track length')
    for(let j=0;j<bones.length;j++){
      const {i,sourceT,sourceQ,parent,sourceOffset,sourceLocal}=bones[j]
      sourceQ.fromArray(localRotations,4*i).normalize().premultiply(sourceLocal)
      sourceT.fromArray(localTranslations,3*i).multiplyScalar(100).add(sourceOffset)
      if(parent){
        sourceT.applyQuaternion(parent.sourceQ).add(parent.sourceT)
        sourceQ.premultiply(parent.sourceQ).normalize()
      }
    }
    // Scale motion relative to the fitted pelvis, preserving its rest position.
    pelvis.worldT.subVectors(pelvis.sourceT,pelvis.sourceBindT).multiplyScalar(heightRatio).add(pelvis.refT)
    pelvis.worldQ.multiplyQuaternions(pelvis.sourceQ,hipRotation).normalize()
    // Align each interpolated chain with its fitted parent's orientation.
    for(let i=0;i<chains.length;i++){
      const {parent,alignment,pairs}=chains[i]
      if(parent)align.copy(parent.worldQ).multiply(alignment).multiply(tmp.copy(parent.sourceQ).conjugate())
      else align.identity()
      for(let j=0;j<pairs.length;j++){
        const {a,b,alpha,bone,offset}=pairs[j]
        fastLerp(bone.worldQ,a.sourceQ,b.sourceQ,alpha).premultiply(align).multiply(offset).normalize()
        bone.worldT.copy(bone.offset)
        if(bone.parent)bone.worldT.applyQuaternion(bone.parent.worldQ).add(bone.parent.worldT)
      }
    }
    // Stash local channels that follow the solved limbs (neck, hands'
    // children, etc). No full skeleton copy or per-frame heap buffers.
    for(let i=0;i<bones.length;i++){
      const b=bones[i]
      if(!b.body&&!b.effector){
        b.local.copy(b.worldQ)
        if(b.parent)b.local.premultiply(tmp.copy(b.parent.worldQ).conjugate())
      }
    }
    // Stretch is relative to the source's straight-line bind reach.
    for(let i=0;i<goals.length;i++){
      const {start,end,ratio,correction,rotation}=goals[i]
      if(start.parent===pelvis){
        end.goalT.copy(end.refT)
        end.goalQ.copy(end.refQ)
        continue
      }
      end.goalT.subVectors(end.sourceT,start.sourceT).multiplyScalar(ratio).add(start.worldT).add(correction)
      end.goalQ.multiplyQuaternions(end.sourceQ,rotation).normalize()
      // To avoid unstable Euler angles, snap nearly
      // vertical goals to +/-90 degrees pitch with zero roll. Expressed
      // in the converted DNA basis, its singularity test is x*y + z*w.
      const {x,y,z,w}=end.goalQ,singularity=x*y+z*w
      if(Math.abs(singularity)>.4999995){
        const sign=Math.sign(singularity)
        end.goalQ.set(x,sign*x,sign*w,w).normalize()
      }
    }
  }
  return {bones,byName,count,fk,ik}
}

function writeZYX(d,k,r){
  const {x,y,z,w}=r,sin=2*(w*y-z*x)
  d[k+4]=Math.asin(Math.max(-1,Math.min(1,sin)))
  if(Math.abs(sin)>1-1e-13){
    d[k+3]=0
    d[k+5]=Math.atan2(2*(z*w-x*y),1-2*(x*x+z*z))
  }else{
    d[k+3]=Math.atan2(2*(y*z+w*x),1-2*(x*x+y*y))
    d[k+5]=Math.atan2(2*(x*y+w*z),1-2*(y*y+z*z))
  }
}

/**
 * Compile once for a given target bind. The caller supplies bind-relative
 * XYZW rotations, metric local translation deltas and zeroed poser channels.
 * Returns the same output array. No sample state is carried across calls.
 */
export function createRetargeter(body,rest){
  const {bones,byName,count,fk,ik}=prepareRetargetPass(body,rest)
  const {pelvis}=byName,inv=q(),delta=v()
  return function retarget(localRotations,localTranslations,d){
    if(d.length!==9*count)throw new RangeError('Unexpected poser output length')
    fk(localRotations,localTranslations)
    ik()
    // None translation mode and PBIK's final removal of stretch preserve
    // all local offsets except the free pelvis.
    inv.copy(pelvis.parent.worldQ).conjugate()
    delta.subVectors(pelvis.worldT,pelvis.parent.worldT).applyQuaternion(inv)
      .sub(pelvis.offset).multiplyScalar(.01).toArray(d,9*pelvis.i)
    for(let j=0;j<bones.length;j++){
      const b=bones[j]
      if(b.body||b.effector)b.local.multiplyQuaternions(inv.copy(b.parent.worldQ).conjugate(),b.worldQ)
      b.local.premultiply(b.invLocal).normalize()
      writeZYX(d,b.i*9,b.local)
    }
    return d
  }
}
