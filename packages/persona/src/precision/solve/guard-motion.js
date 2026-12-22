// Offer a rollback of eye sliders changed by this fit when the intermediate
// blink fails. Never move a setting beyond either endpoint of the edit.
import {allPresets} from '../../head/catalog.js'
import {adjusted,sliders,displaced,protectedPoints} from './parameters.js'
import {folded,fitSamples,validationStats,regionalRegressions} from './fit.js'
import {measureSurface,point} from './surface.js'
import {projectedAreas,sweep} from './expression-sweep.js'

const id=p=>p.side?p.side+'.'+p.key:p.key
const target=.10 // a margin above the sweep's projected area threshold of .07

// After a manual pass only roll back eye changes relative to the original
// identity. A shared control cannot safely undo two different side deltas.
export function editedEyes(base,head){
  if(head.preset!==base.preset)throw Error('Use the same underlying identity for both faces.')
  const changes={}
  for(const param of sliders(head,true)){
    if(param.region!=='Eyes')continue
    const {key,shape,side}=param
    const value=(h,s)=>shape?h.values?.[key]??allPresets[h.preset]?.values?.[key]??0:h.anatomy?.[s]?.[key]??0
    const delta=s=>value(head,s)-value(base,s)
    if(!side&&delta('left')!==delta('right'))continue
    const amount=delta(side??'left')
    if(amount&&Number.isFinite(amount)&&-amount>=param.lo&&-amount<=param.hi)changes[id(param)]=amount
  }
  return changes
}

export function guardMotion({data,pose,head,bvh,rig,sampleHead,changes,onSweep}){
  const evaluate=h=>rig.apply({positions:data.anchor},h).head.anchor
  const motion=h=>{
    const result=sweep(data.triangles,evaluate,sampleHead,h)
    onSweep?.(h,result)
    return result
  }
  const original=motion(head)
  const skip=(reason,details={})=>({head,report:{accepted:false,reason,initialFlags:original.flags.length,...details}})
  if(!original.flags.length)return skip('No motion flags')
  if(!original.flags.some(f=>f.expression?.blink!=null))return skip('No blink flags')
  const params=sliders(head,true).filter(p=>p.region==='Eyes'&&changes[id(p)])
  if(!params.length)return skip('No fitted eye sliders to restore')

  const nearest=measureSurface(bvh)
  const initial=pose(sampleHead).slice()
  const {samples}=fitSamples(data,initial,nearest)
  const train=samples.filter(s=>!s.hold&&s.name==='Eyes')
  const measure=p=>validationStats(samples.filter(s=>s.hold).map(s=>({
    ...s,distance:nearest(point(p,s.i)).distance
  })))
  const before=measure(pose(head))
  if(!train.length||!before.Eyes)return skip('No usable eye split')
  const pins=protectedPoints(rig,head)
  const protectedStart=pose(head).slice()
  const loss=p=>train.reduce((v,s)=>v+Math.min(3,nearest(point(p,s.i)).distance)**2,0)/train.length
  const x=params.map(()=>0)
  let h=head,current=original
  for(let round=0;round<6&&current.flags.length;round++){
    const {expression,min}=current.worst
    const local=h=>evaluate({...h,expression,rawExpression:{}})
    const reference=local(sampleHead).slice()
    const oldLoss=loss(pose(h))
    let best
    // Search a single failing pose cheaply, then sweep the winning step
    // through every pose. A new failure may be on the opposite side.
    function trial(i,value){
      const v=x.slice()
      v[i]=value
      const next=adjusted(head,params,v)
      const ratio=projectedAreas(data.triangles,reference,local(next)).min
      if(ratio<=min+.004)return
      const p=pose(next)
      if(!p.every(Number.isFinite)||folded(data.triangles,initial,p)||pins.some(j=>displaced(protectedStart,p,j)))return
      const score=(ratio-min)/(.015+Math.max(loss(p)-oldLoss,0))
      return {score,i,value,next,ratio}
    }
    for(let i=0;i<params.length;i++){
      const value=-changes[id(params[i])]
      if(x[i]===value)continue
      const c=trial(i,value)
      if(c&&(!best||c.score>best.score))best=c
    }
    if(!best)break
    // Near a safe endpoint keep as much of this edit as possible, on the
    // same half-unit grid as fitSurface. Recheck the full motion below.
    if(best.ratio>=target){
      let lo=x[best.i],hi=best.value
      for(let k=0;k<10&&Math.abs(hi-lo)>.5;k++){
        const mid=Math.round(hi+lo)/2
        const c=trial(best.i,mid)
        if(c&&c.ratio>=target){best=c;hi=mid}
        else lo=mid
      }
    }
    h=best.next
    x[best.i]=best.value
    current=motion(h)
  }
  if(current.flags.length)return skip('Blink rollback could not clear all motion flags',{trialFlags:current.flags.length})
  const after=measure(pose(h)),regressions=regionalRegressions(before,after)
  const restored=Object.fromEntries(x.flatMap((v,j)=>v?[[id(params[j]),v]]:[]))
  // Explicit tradeoff: small scan regressions can buy a stable blink.
  // Larger regressions need manual inspection before changing identity.
  if(after.All.mean-before.All.mean>.05||after.Eyes.mean-before.Eyes.mean>.1||
    regressions.some(r=>r.increaseMm>.25))
    return skip('Blink rollback exceeded surface budget',{before,trial:after,regressions})
  return {head:h,report:{accepted:true,reason:'Restored eye controls to clear motion flags',
    initialFlags:original.flags.length,initialWorst:original.worst,finalFlags:current.flags.length,
    finalWorst:current.worst,before,after,regressions,restored}}
}
