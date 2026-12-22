import {configure} from '../posing/poses.js'
import {digitAngles} from '../extremities/angles.js'
import {digitPose} from '../extremities/captured-toes.js'
import {createFolds} from '../extremities/folds.js'
import {createFootContact} from '../extremities/foot-contact.js'

const frames=4655,fps=30,length=(frames-1)/fps
export const sitting={label:'Sitting · foot motion',frames,fps,length,body:true,seated:true}

export function seatedTrack(bytes,idle){
  const data=new Float32Array(bytes)
  if(data.length!==frames*60||!data.every(Number.isFinite))throw Error('Invalid seated foot track')
  return {...sitting,sampler(options){
    const sample=idle.sampler(options),q=new Float32Array(60)
    const first=sample(0).raw.slice()
    const feet={right:q.subarray(0,30),left:q.subarray(30)}
    // Run a whole number of idle cycles, so the face and spine loop
    // with the capture. Ease between the end and start of each idle.
    const cycles=Math.round(length/idle.length)
    return time=>{
      const frame=Math.max(0,Math.min(frames-1,time*fps)),k=Math.floor(frame),f=frame-k
      const a=k*60,b=Math.min(frames-1,k+1)*60
      for(let j=0;j<60;j++)q[j]=data[a+j]+f*(data[b+j]-data[a+j])
      const phase=time*cycles/length%1
      const keys=sample(phase*idle.length)
      const weight=Math.min(1,phase*70,(1-phase)*70)
      const blend=weight*weight*(3-2*weight)
      if(blend<1)for(let i=0;i<first.length;i++)keys.raw[i]=first[i]+(keys.raw[i]-first[i])*blend
      return {...keys,feet,weight:blend}
    }
  }}
}

export function seatedSolver(body,model,s,rig,convert,sample){
  const setup=configure(body),finish=createFolds(body),contact=createFootContact(body)
  const neutral=new Float64Array(body.jointNames.length*9),idle=neutral.slice()
  const zero=sample(0)
  convert(zero.rotations,zero.translations,neutral)
  const upper=[]
  body.jointNames.forEach((name,i)=>{
    if(/^(spine_0\d|neck_0\d|head|clavicle_[lr])$/.test(name))
      upper.push([9*i+3,name.startsWith('clavicle')?.03:name.startsWith('spine')?.055:.48])
  })
  const soles={right:[],left:[]}
  for(let k=0;k<body.anchor.length;k+=3)if(body.anchor[k+1]<.15)soles[body.anchor[k]<0?'right':'left'].push(k+1)
  return (keys,rest,d,options)=>{
    const {feet,weight}=keys
    const digits={...s.digits}
    for(const side in feet){
      feet[side].correction=0
      digits[side]={...digits[side],...digitPose(feet[side])}
    }
    idle.fill(0)
    convert(keys.rotations,keys.translations,idle)
    const angles=digitAngles(digits,undefined,'sitting')??{}
    function solve(){
      setup(d,'sitting',{feet,angles},rest)
      for(const [k,gain] of upper)for(let j=k;j<k+3;j++)d[j]+=(idle[j]-neutral[j])*gain*weight
      const result=rig(rest,'a',{...options,ground:false})
      finish(result,digits,{ground:false,rest})
      return result
    }
    // Measure the support surface after toe hinges and skin correctives.
    // Re-solve each chain independently. Never bob the seat to ground a toe.
    let result=solve()
    for(const side in feet){
      let low=Infinity
      for(const j of soles[side])low=Math.min(low,result.positions[j])
      feet[side].correction=.001+feet[side][24]*.001-low
    }
    // Keep the supporting arm on the cushion. Only the other wrist follows the lap.
    const rise=result.joints[body.jointNames.indexOf('calf_r')*3+1]-
      result.joints[body.jointNames.indexOf('thigh_r')*3+1]+.029+feet.right.correction
    angles.lowerarm_r=[0,0,-rise*169]
    result=solve()
    contact.apply(result.positions,{digits,left:(digits.left.padCompression??70)*.01,right:(digits.right.padCompression??70)*.01})
    return {...result,seated:true,digits,footPressure:contact.pressure}
  }
}

// Keep the idle blinks and small gaze changes around a shared point of interest.
export function seatedExpression(names){
  if(!names)return null
  const channels=['L','R'].map(side=>['mouthCornerPull','mouthDimple','eyeCheekRaise','eyeLookRight','eyeLookLeft','eyeLookUp','eyeLookDown','eyeBlink']
    .map(key=>names.indexOf(key+side)))
  return (raw,time,length)=>{
    const phase=2*Math.PI*time/length
    for(const [i,[smile,dimple,cheek,right,left,up,down,blink]] of channels.entries()){
      const amount=(i?.34:.41)+.06*Math.sin(phase*19)
      raw[smile]+=amount*(1-raw[smile])
      raw[dimple]+=.17*amount*(1-raw[dimple])
      raw[cheek]+=.26*amount*(1-raw[cheek])
      const open=1-raw[blink]
      const x=-.32*open+.29*(raw[right]-raw[left]),y=.12*open+.4*(raw[up]-raw[down])
      raw[right]=Math.max(0,x);raw[left]=Math.max(0,-x)
      raw[up]=Math.max(0,y);raw[down]=Math.max(0,-y)
    }
  }
}
