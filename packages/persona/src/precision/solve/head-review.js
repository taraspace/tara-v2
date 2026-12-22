import {fitSamples,folded,regionalRegressions,validationStats} from './fit.js'
import {detailFit,triangleChecks} from './head-detail.js'
import {guardMotion} from './guard-motion.js'
import {refinePoints} from './refine-points.js'
import {sweep} from './expression-sweep.js'
import {measureSurface,point} from './surface.js'
import {displaced,protectedPoints} from './parameters.js'

// The slider solver screens a few poses. MCP also requires the full blink
// sweep of the exact candidate, even when optional rollback is disabled.
export function reviewHeadFit({data,pose,rig,bvh,grid,head:sampleHead},fit,options,say=()=>{}){
  const {report}=fit
  let {head}=fit
  const args={data,pose,rig,bvh,sampleHead}
  const checked=new WeakMap()
  let guard=null,refinement=null
  if(options.guardMotion||options.intensive){
    say('Checking fitted eye controls through the blink…')
    const result=guardMotion({...args,head,changes:report.changes,onSweep:(h,m)=>checked.set(h,m)})
    head=result.head
    const {accepted,reason,initialFlags,restored={}}=result.report
    guard={accepted,reason,initialFlags,restored}
  }
  if(options.refine||options.intensive){
    say('Refining broad residuals with precision points…')
    const result=refinePoints({...args,head})
    head=result.head
    const {accepted,reason,added,peakMm,protectedMm}=result.report
    refinement={accepted,reason,added,peakMm,protectedMm}
  }

  let detail
  if(options.intensive){
    const result=detailFit({...args,head},grid,say)
    head=result.head
    const {passes,before,after}=result
    detail={passes,before,after}
  }

  // Refinement checks its result against the slider fit. Recheck the final
  // surface against the original input, on the original fixed sample split.
  say('Measuring reserved face regions and checking motion…')
  const nearest=measureSurface(bvh),base=pose(sampleHead).slice()
  const {samples,excludedSamples}=fitSamples(data,base,nearest)
  const candidate=pose(head)
  if(!candidate.every(Number.isFinite))throw Error('Invalid candidate geometry')
  let normalWarnings=0
  const final=validationStats(samples.map(({i,name,normal,hold})=>{
    const hit=nearest(point(candidate,i))
    if(hit.normal.dot(normal)<.25)normalWarnings++
    return {name,hold,distance:hit.distance}
  }))
  const initial=report.history[0].validation,sliders=report.history.at(-1).validation
  if(!initial.All||!final.All||samples.length!==report.samples||excludedSamples!==report.excludedSamples||
    Object.keys(initial).some(name=>final[name]?.n!==initial[name].n))throw Error('Face validation samples changed')
  if(detail){
    const measure=triangleChecks(data,samples,nearest)
    detail.triangles={before:measure(base),after:measure(candidate)}
  }
  const safetyFlags=[]
  if(detail?.before.valid&&(!detail.after.valid||detail.after.regions.All.iou<detail.before.regions.All.iou-.001))
    safetyFlags.push('headVolumeRegressed')
  if(folded(data.triangles,base,candidate))safetyFlags.push('foldedSurface')
  if(protectedPoints(rig,sampleHead).some(i=>displaced(base,candidate,i)))safetyFlags.push('movedPin')
  if(final.All.mean>initial.All.mean)safetyFlags.push('reservedMeanIncreased')
  const evaluate=h=>rig.apply({positions:data.anchor},h).head.anchor
  const motion=checked.get(head)??sweep(data.triangles,evaluate,sampleHead,head)
  if(motion.flags.length)safetyFlags.push('motion')
  return {head,report:{...report,review:{
    initial,sliders,final,normalWarnings,regressions:regionalRegressions(initial,final),
    guardMotion:guard,refinement,...(detail&&{detail}),
    addedPoints:(refinement?.added??0)+(detail?.passes.reduce((n,p)=>n+p.added,0)??0),
    motion:{...motion,extraPoses:motion.extraPoses.length},safetyFlags
  }}}
}
