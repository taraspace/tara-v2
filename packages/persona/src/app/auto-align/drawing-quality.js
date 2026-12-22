import {handTrace} from './drawing-hands.js'
import {handProfile} from './drawing-hand-profile.js'
import {armOverlap,facingMask,profileMask} from './drawing-hand-mask.js'

const known=x=>Number.isFinite(x)&&x>=0&&x<=1

// The projection includes the editor origin. Both ink trackers work in
// model metres relative to that origin, even with a perspective lens.
function wrist(body,view,m,sign){
  const index=body.jointNames.indexOf(sign===1?'hand_l':'hand_r')
  if(index<0||3*index+2>=m.joints.length)return
  const p=view.pointFor()(m.joints,index)
  const x=p.x-view.origin.x,y=p.y-view.origin.y
  if(Number.isFinite(x)&&Number.isFinite(y))return {x,y}
}

function profileQuality(body,view,m,row){
  if(!view.ink)return
  const p=wrist(body,view,m,1)
  if(!p)return
  const trace=handProfile(view,p.x,p.y,p.y-.091*view.stature)
  const crop=profileMask(view,trace)
  const compare=armOverlap(body,view,crop)
  if(!compare)return
  const {score,regions}=compare(m)
  const [upperArm,forearm,wristScore,palm,fingers]=regions
  Object.assign(row,{arm:score,upperArm,forearm,wrist:wristScore,palm,fingers})
  // Measure the union below the wrist directly. Averaging the palm and
  // finger ratios would overweight small, nearly occluded fingers.
  const offset=crop.bands[2]
  const hand={...crop,top:crop.top+offset,height:crop.height-offset,
    pixels:crop.pixels.subarray(offset*crop.width),bands:[]}
  row.hand=armOverlap(body,view,hand)?.(m).score??null
}

function facingQuality(body,view,m,row){
  if(!view.cuts||!view.mask.rows)return
  const scores=[]
  for(const sign of [1,-1]){
    const p=wrist(body,view,m,sign)
    if(!p)continue
    const facing=view.angle==='Back'?-sign:sign
    const trace=handTrace(view,facing,view.stature,facing*p.x,p.y)
    const crop=facingMask(view,trace,facing)
    if(!crop)continue
    const cut=Math.round(view.mask.h-(trace.tip+.043*view.stature+view.origin.y-view.placement.y)/trace.step)-crop.top
    if(cut>0&&cut<crop.height)crop.bands=[cut]
    const compare=armOverlap(body,view,crop,sign)
    if(!compare)continue
    const {score,regions}=compare(m)
    const side=sign===1?'left':'right'
    row[side+'Hand']=score
    row[side+'Fingers']=regions[1]??null
    scores.push(score)
  }
  if(scores.length)row.hand=scores.reduce((a,b)=>a+b)/scores.length
}

// Capture numbers now, before the next rig evaluation reuses its buffers
// or camera calibration changes the view. Never apply a Side-only pose.
export function drawingQuality(body,views,m){
  return views.map(v=>{
    const result=v.scoreShared?v.scoreShared(m,true):v.score?.(m)
    const full=result?.score??result
    const row={angle:v.angle,full:known(full)?full:null,bands:Array.from(result?.regions??[]),hand:null}
    if(body?.jointNames&&body.parents&&body.offsets&&body.jointIds&&body.weights&&body.triangles&&
      m?.joints&&m.positions&&v.pointFor&&v.mask&&v.origin&&v.stature>0&&v.placement?.height>0){
      if(v.side)profileQuality(body,v,m,row)
      else facingQuality(body,v,m,row)
    }
    return row
  })
}

// Coarse or missing observations do not constrain a first fit. Once a
// region already agrees well, a narrower crop or lost observation cannot
// hide a regression. Allow a little extra quantization noise on thin tips.
export function preservesQuality(before,after){
  const safe=(a,b,min,margin=.005)=>!known(a)||a<min||known(b)&&b>=a-margin-1e-10
  return before.every((a,i)=>{
    const b=a.angle==null?after[i]:after.find(x=>x.angle===a.angle)
    if(!safe(a.full,b?.full,.90))return false
    if(a.bands?.some((v,j)=>!safe(v,b?.bands?.[j],.90)))return false
    for(const key of ['arm','upperArm','forearm','wrist','palm','leftHand','rightHand'])
      if(!safe(a[key],b?.[key],.80))return false
    // A newly visible second hand should not dilute the score of the
    // first. Both anatomical hands were checked individually above.
    const partial=known(a.leftHand)!==known(a.rightHand)
    const both=known(b?.leftHand)&&known(b?.rightHand)
    if(!(partial&&both)&&!safe(a.hand,b?.hand,.80))return false
    return ['fingers','leftFingers','rightFingers'].every(k=>safe(a[k],b?.[k],.65,.01))
  })
}
