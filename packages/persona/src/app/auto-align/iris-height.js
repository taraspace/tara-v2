import {folded} from '../../precision/solve/step.js'
import {allExpressionPresets,faces} from '../../head/catalog.js'

// The artist may have posed just one eye or used a raw rig channel. Do
// not bake that pose into the neutral identity.
export function neutralEyes({expression,rawExpression}){
  const values=typeof expression==='string'?allExpressionPresets[expression]?.values:expression
  return !faces.some(([id,,, ...ops])=>values?.[id]&&ops.some(op=>
    (Array.isArray(op)?op[0]:op).startsWith('eye')))&&
    !Object.entries(rawExpression??{}).some(([key,v])=>v&&/^(CTRL_expressions\.)?eye/.test(key))
}

// Fraction down the opening, in a frame aligned to the two outer corners.
// Only accept a pair of open, well-resolved, approximately front-facing eyes.
// A single portrait cannot reliably separate a large gaze change from anatomy.
export function irisPositions({points:p,photo}){
  if(!photo||!p)return
  const ids=[33,133,159,145,263,362,386,374,468,469,471,473,474,476]
  if(ids.some(i=>!p[i]?.confidence||!Number.isFinite(p[i].x+p[i].y)))return
  const dx=p[263].x-p[33].x,dy=p[263].y-p[33].y
  const span=Math.hypot(dx,dy)
  if(!(span*photo.height>=95))return
  const x=i=>(dx*p[i].x+dy*p[i].y)/span
  const y=i=>Math.sign(dx)*(dx*p[i].y-dy*p[i].x)/span
  const values=[],widths=[],inward=[]
  for(const [a,b,t,l,c] of [[33,133,159,145,468],[362,263,386,374,473]]){
    const width=x(b)-x(a),gap=y(t)-y(l),diameter=Math.abs(x(c+1)-x(c+3))
    const center=(x(c)-x(a))/width,fraction=(y(t)-y(c))/gap
    if(width*photo.height<30||gap*photo.height<8||gap<.18*width||gap>.6*width||
      diameter<.24*width||diameter>.65*width||center<.34||center>.66||
      fraction<.30||fraction>.66)return
    // Order by image side even when detection retried on a mirror.
    inward.push((center-.5)*(a===33?1:-1))
    widths.push(width)
    values.push(fraction)
  }
  if(Math.min(...widths)<.72*Math.max(...widths)||Math.abs(values[0]-values[1])>.09)return
  if(dx<0){values.reverse();inward.reverse()}
  // Keep the established vertical fit on small or oblique portraits. Horizontal
  // displacements are subtler and need a stricter view and resolution check.
  const centered=p[1]?.confidence&&Math.abs(x(1)-(x(33)+x(263))/2)<=.10*span
  const nearFront=centered&&Math.min(...widths)>=.86*Math.max(...widths)&&Math.min(...widths)*photo.height>=50
  return {height:values,inward:nearFront?inward:undefined}
}

export function irisFractions(data){
  return irisPositions(data)?.height
}

// Equal travel preserves existing left/right differences. Test the predicted
// correction and bracket it, keeping the smallest error on the rendered pair.
export async function refineIris(target,before,param,probe){
  const error=v=>v.map((x,i)=>Math.abs(x-target[i]))
  const initial=error(before)
  const delta=before.map((v,i)=>v-target[i])
  if(delta[0]*delta[1]<=0||Math.max(...initial)<.018)return
  const guess=(delta[0]+delta[1])*.5*800 // ~10 mm opening, 1.25 mm travel
  let score=initial[0]+initial[1],best
  // Reserve the outer 20 units for artists. A second solve cannot push
  // the same pair further and further toward a hard stop.
  const lo=Math.max(-80,Math.min(0,param.lo+20)),hi=Math.min(80,Math.max(0,param.hi-20))
  const tried=new Set([0])
  for(const scale of [1,1.5,.5]){
    const d=Math.max(lo,Math.min(hi,Math.round(guess*scale)))
    if(tried.has(d))continue
    tried.add(d)
    const after=await probe(d)
    if(!after)continue
    const e=error(after)
    if(e.some((v,i)=>v>=initial[i])||e[0]+e[1]>=score-.005)continue
    score=e[0]+e[1]
    best={delta:d,target,before,after}
    if(Math.max(...e)<.01)break
  }
  return best
}

// Signed fractions of each opening width. Image left and image right both
// increase toward the nose. A lateral glance puts them in opposite directions.
export function inwardError(target,sample){
  if(target.inward&&sample.inward)return sample.inward.map((v,i)=>v-target.inward[i])
}

// Only address excess convergence on a nearly centered, neutral pair. Do
// not infer an asymmetric correction or a deliberate gaze from one image.
export async function refineSpacing(target,before,param,probe){
  const initial=inwardError(target,before)
  if(!initial||!param||initial.some(v=>v<.015)||initial[0]+initial[1]<.05)return
  for(const pair of [target.inward,before.inward]){
    if(pair.some(v=>Math.abs(v)>.08)||Math.abs(pair[0]-pair[1])>.05)return
  }
  // A full globeOut step moves the globe 1.65 mm. The lid follows
  // partway. Limit a solve to about 0.9 mm and leave room for hand edits.
  const limit=Math.min(55,Math.floor(param.hi-20))
  if(limit<1)return
  let best,score=initial[0]+initial[1]
  for(const delta of new Set([Math.ceil(limit/2),limit])){
    const after=await probe(delta)
    if(!after)continue
    const residual=inwardError(target,after)
    if(!residual||residual.some((v,i)=>Math.abs(v)>initial[i]-.005))continue
    const heightError=(row,i)=>Math.abs(row.height[i]-target.height[i])
    if(after.height.some((_,i)=>heightError(after,i)>heightError(before,i)+.01))continue
    const error=Math.abs(residual[0])+Math.abs(residual[1])
    if(score-error<.005)continue
    best={delta,before:initial,after:residual}
    score=error
  }
  return best
}

// A narrow lid fold can disappear again at full closure. Check only final
// proposals, in matched poses at 1% intervals. Keep one batch of reference
// buffers and yield to the editor's progress/cancel handler between batches.
export function irisMotionGuard({head,anchor,triangles},baseline,progress){
  const poses=Array.from({length:101},(_,i)=>({blink:(i+50)%101/100}))
  poses.push({lookX:-.75},{lookX:.75},{lookY:-.75},{lookY:.75})
  const pose=(h,expression)=>head.apply({positions:anchor},{...h,expression,rawExpression:{}}).head.anchor
  const refs=[]
  return async candidate=>{
    for(let i=0;i<poses.length;i+=10){
      await progress('Checking eyelids in motion')
      const end=Math.min(i+10,poses.length)
      for(let j=i;j<end;j++){
        const base=pose(baseline,poses[j])
        if(refs[j-i])refs[j-i].set(base)
        else refs[j-i]=base.slice()
      }
      for(let j=i;j<end;j++)if(folded(triangles,refs[j-i],pose(candidate,poses[j])))return false
    }
    return true
  }
}
