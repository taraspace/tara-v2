import {Vector3,Quaternion,Euler} from 'three'
import {prepareLegs} from '../posing/legs.js'
import {toes} from '../extremities/controls.js'
import {digitAngles} from '../extremities/angles.js'
import {digitPose} from '../extremities/captured-toes.js'
import {createFolds} from '../extremities/folds.js'
import {createFootContact} from '../extremities/foot-contact.js'
import {toeBendLocks,footsieSprings} from '../dynamics/toe-spring.js'
import {heelSink} from '../dynamics/plantar.js'
import {smooth} from '../math/mesh.js'

const sides=['left','right'],rad=Math.PI/180
const v=(a,k=0)=>new Vector3().fromArray(a,k)
const ahead=yaw=>new Vector3(Math.sin(yaw),0,Math.cos(yaw))
const up=new Vector3(0,1,0)

// The capture owns the support chain. Keep the fitted shape and respect
// manual toe keys, including a user-authored straight (zero) bend.
export function captureDigits(settings,side,key,additional){
  const local=settings[side],locks=toeBendLocks(settings,side)
  const pose=digitPose(key.subarray(55,85))
  delete pose.toeCurl
  for(const [id,delta] of Object.entries(additional))pose[id]=(pose[id]??0)+delta
  for(const [i,id] of toes.entries()){
    if(locks[i])for(const joint of ['Mtp','Ip','Dip'])delete pose[id+joint]
    for(const joint of ['Spread','Roll'])if(Number.isFinite(local?.[id+joint]??settings[id+joint]))delete pose[id+joint]
  }
  for(const key of ['toeFan','plantarFolds'])if(Number.isFinite(local?.[key]??settings[key]))delete pose[key]
  return {...local,...pose}
}

// Convert target pitch around the fitted ball, keeping its contact in
// place. Share heel sink with the sole response so it is applied once.
function lowerHeel(target,amount,digits){
  const {arm,rotation,ankle}=target
  const span=Math.hypot(arm.x,arm.z)
  const axis=new Vector3(arm.z,0,-arm.x).normalize()
  const pitch=-amount/Math.max(.04,span)
  const r=new Quaternion().setFromAxisAngle(axis,pitch)
  ankle.add(arm)
  rotation.premultiply(r)
  ankle.sub(arm.applyQuaternion(r))
  digits.ballFlex+=pitch/rad
}

// Fit the lowest point of this particular foot to the measured air gap.
// Clearance is already in metres. Include it when testing heel support.
export function seatAnkle(target,clearance,lowSole,lowHeel,digits,load,previousLoad){
  const correction=clearance-lowSole
  target.ankle.y+=correction
  const amount=heelSink(digits,load,lowHeel+correction,previousLoad)
  if(amount)lowerHeel(target,amount,digits)
  return amount
}

const transverse=[-25,-20,-15,-10,-5,0,5].map(a=>Math.tan(a*rad))
export function transverseRoom(p,legs){
  let shift=Infinity
  for(const slope of transverse){
    let gap=0
    for(const {sole,sign} of legs){
      let edge=Infinity
      for(const k of sole)edge=Math.min(edge,sign*(p[k-1]-slope*p[k+1]))
      gap+=edge
    }
    if(gap>=.0025)return 0
    shift=Math.min(shift,(.0025-gap)/2)
  }
  return shift
}

export function footsieSolver(body,model,s,rig,convert,sample){
  const settings=s.digits??{left:{},right:{}}
  const spring=footsieSprings(sample,settings,sample(0).support)
  const index=Object.fromEntries(body.jointNames.map((name,i)=>[name,i]))
  const support=prepareLegs(body),finish=createFolds(body),contact=createFootContact(body)
  const upper=[]
  for(const [id,name] of body.jointNames.entries()){
    if(/^(spine_|neck_|head|clavicle_|upperarm_|lowerarm_|hand_|thumb_|index_|middle_|ring_|pinky_)/.test(name))upper.push(9*id+3)
  }
  const idle=new Float64Array(body.jointNames.length*9)
  const pelvic=new Quaternion().fromArray(model.rest.rotations,4*index.pelvis).normalize()
  const pelvis=v(model.rest.joints,3*index.pelvis)
  const legs=sides.map((side,h)=>{
    const tag=h?'_r':'_l',sign=h?-1:1
    const joint=name=>v(model.rest.joints,3*index[name+tag])
    const ankle=joint('foot'),arm=joint('ball').sub(ankle)
    const sole=[],heel=[]
    let lo=Infinity,hi=-Infinity
    for(let k=0;k<body.anchor.length;k+=3){
      if(body.anchor[k]*sign<=0||body.anchor[k+1]>.12)continue
      sole.push(k+1)
      if(body.anchor[k+2]>.1){
        const x=model.rest.positions[k]
        lo=Math.min(lo,x);hi=Math.max(hi,x)
      }
      if(body.anchor[k+2]<.019)heel.push(k+1)
    }
    const spread=(settings[side]?.toeSpacing??settings.toeSpacing??0)*.001
    const allowance=Math.max(0,(hi-lo-.096)*.45)+1.3*spread
    return {side,sign,arm,sole,heel,allowance}
  })
  function low(p,ids){
    let y=Infinity
    for(const i of ids)y=Math.min(y,p[i])
    return y
  }
  return (keys,rest,d,options)=>{
    const {feet,time,previousLoad}=keys
    const digits={...settings},targets={},compression={},load={}
    let scale=0,yaw=0
    for(const leg of legs){
      const {side,arm}=leg,q=feet[side]
      digits[side]=captureDigits(settings,side,q,spring(time,side))
      // The native ball hinge sits farther behind the toe roots. Open
      // it progressively to let the ball share support with the tips.
      digits[side].ballFlex+=smooth(7,38,q[59])*5
      load[side]=q[88]
      scale+=.5*arm.length()/v(q,93).length()
      yaw+=.5*q[58]*rad
    }
    // Support shifts from the rearfoot towards the ball as a heel rises.
    // Both legs share one pelvis. Tilt it gently towards the loaded side,
    // then counter the tilt in the spine to keep the head upright.
    const centre=new Vector3()
    for(const {side,arm,sign,allowance} of legs){
      const q=feet[side],rotation=new Quaternion().fromArray(q,7).normalize()
      const source=v(q,93).applyQuaternion(rotation)
      const ball=v(q).add(source).multiplyScalar(scale)
      // The ankle-to-ball lever of a new identity need not have the
      // same toe-out in the bind pose. Match the projected heading while
      // preserving the native heel rise and both segment lengths.
      const lever=arm.clone().applyQuaternion(rotation)
      const turn=Math.atan2(source.x,source.z)-Math.atan2(lever.x,lever.z)
      const align=new Quaternion().setFromAxisAngle(up,turn)
      rotation.premultiply(align)
      lever.applyQuaternion(align)
      // A constant allowance for a wide fitted forefoot maintains spacing
      // without translating a planted foot as the toes spread and relax.
      ball.x+=sign*allowance
      // The capture banks the medial column when rising. Correct the
      // native forefoot's additional bank about the planted ball itself.
      digits[side].ballRoll=-8*smooth(14,35,q[59])*smooth(-11,2,sign*q[60])
      const ankle=ball.clone().sub(lever)
      const heading=q[58]*rad
      const cop=ankle.clone().addScaledVector(ahead(heading),.041*scale)
      cop.lerp(ball,smooth(5,49,q[59]))
      centre.addScaledVector(cop,load[side])
      const pole=ahead(.62*heading+.38*yaw+sign*5*rad)
      targets[side]={ankle,pole,rotation,arm:lever}
    }
    centre.addScaledVector(ahead(yaw),-.019*scale)
    const roll=Math.max(-.195,Math.min(.195,(targets.left.ankle.y-targets.right.ankle.y)*2.38))
    const tilt=new Quaternion().setFromEuler(new Euler(0,yaw,roll,'YXZ'))
    const rotation=pelvic.clone().conjugate().multiply(tilt).multiply(pelvic)
    const angles=new Euler().setFromQuaternion(rotation,'ZYX')
    d.fill(0)
    d[0]=centre.x-pelvis.x;d[2]=centre.z-pelvis.z
    d.set([angles.x,angles.y,angles.z],9*index.pelvis+3)
    idle.fill(0)
    convert(keys.rotations,keys.translations,idle)
    for(const k of upper)for(let j=k;j<k+3;j++)d[j]=idle[j]
    for(const name of ['spine_01','spine_02','spine_03','spine_04'])d[9*index[name]+4]+=.25*roll

    function solve(){
      support(rest,d,'footsie',targets)
      // Clear the previous iteration even if its new ball angle became
      // exactly zero and digitAngles omits the channel.
      for(const name of ['ball_l','ball_r'])d.fill(0,index[name]*9+3,index[name]*9+6)
      for(const [name,a] of Object.entries(digitAngles(digits)??{})){
        if(!/^(ball_|.*toe_)/.test(name))continue
        const k=index[name]*9+3
        for(let i=0;i<3;i++)d[k+i]=a[i]*rad
      }
      const result=rig(rest,'a',{...options,channels:d,ground:false})
      finish(result,digits,{ground:false,rest,springs:false})
      return result
    }
    // Solve again against the actual skinned and folded surface. Foot
    // lengths, nail seating, toe locks and spring settings can all vary.
    let result=solve()
    // Manual locks and asymmetric identities can still bring the two
    // surfaces together. Find the best separating plane across the toe
    // arc, using the actual posed sole rather than a bounding sphere.
    const room=transverseRoom(result.positions,legs)
    for(const {side,sign,sole,heel} of legs){
      const target=targets[side]
      target.ankle.x+=sign*room
      compression[side]=seatAnkle(target,feet[side][89],low(result.positions,sole),
        low(result.positions,heel),digits[side],load[side],previousLoad?.[side])
    }
    result=solve()
    contact.apply(result.positions,{...load,digits,previousLoad,compression})
    return {...result,footsie:true,airToes:true,digits,footPressure:contact.pressure,footContact:{compression,previousLoad},footLoads:[load.left*2,load.right*2]}
  }
}
