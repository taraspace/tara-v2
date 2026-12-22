import {Raycaster} from 'three'
import {restoreKeys} from './reset.js'

const ray=new Raycaster()

// Use the same welded face picker as Sculpt. Teeth, eyeballs and the
// reverse side of the face must never select the skin behind them.
export function pickFaceVertex(ctx,ndcPoint){
  const {stage}=ctx
  ray.setFromCamera(ndcPoint,stage.camera)
  const hit=ctx.body.head.picker?.query(stage.model??ctx.model,ray.ray,stage.figure.group.position)
  if(hit?.face&&hit.normal.dot(ray.ray.direction)<0)return hit.id
}

// Stamp immediately, then at eight passes per second while held. Space
// moving dabs by brush size and submit at most one preview per frame.
export function trackFaceBrush(ctx,event,{vertex,stroke,write,local,spacing,pick,active,cursor,done,notify=ctx.notify}){
  const {pointerId,target}=event,doc=target.ownerDocument,view=doc.defaultView
  const events=new AbortController(),opts={signal:events.signal,capture:true}
  const {orbit}=ctx.stage,enabled=orbit.enabled,state=ctx.s
  let frame,pending=null,latest=event,last=event,off=false,then=view.performance.now(),budget=6
  const valid=()=>ctx.s===state&&(ctx.pending??null)===pending&&active()
  function finish(cancel=true){
    if(events.signal.aborted)return
    events.abort();view.cancelAnimationFrame(frame)
    if(target.hasPointerCapture(pointerId))target.releasePointerCapture(pointerId)
    orbit.enabled=enabled;done(cancel)
    // Do not end another control's edit or restore into a different project.
    if(!pending||pending!==ctx.pending||state!==ctx.s)return ctx.guides.paint()
    const restore=s=>restoreKeys(s.head,pending.s.head,[local?'localSmoothing':'smoothing'])
    if(ctx.loading){
      restore(state);ctx.pending=ctx.bodyPreview=null
    }else ctx.edit(s=>{if(cancel)restore(s)},'end')
  }
  function preview(result){
    if(!result)return
    ctx.edit(s=>{
      pending=ctx.pending
      write(s,result)
    },'drag')
  }
  function at(x,y,held){
    // Pointer capture continues to report positions over panels and
    // outside the viewport. A held brush must pause there immediately.
    if(doc.elementFromPoint(x,y)!==target)return
    // Smoothing can move a triangle under a stationary pointer. Keep the
    // same centre until the user moves so a hold cannot chase a new vertex.
    const id=held??pick(x,y)
    if(id!=null&&stroke.canDab(id))return id
  }
  function dab(id,passes=1){
    const start=view.performance.now()
    const result=stroke.dab(id,passes)
    // A large mirrored patch can take longer than the repeat interval.
    // Drop any backlog instead of blocking release or Escape for a batch.
    const cost=(view.performance.now()-start)/passes
    budget=Math.max(1,Math.min(6,Math.floor(50/Math.max(1,cost))))
    return result
  }
  function sample(now,release=false){
    const dx=latest.clientX-last.clientX,dy=latest.clientY-last.clientY
    const distance=Math.hypot(dx,dy),elapsed=Math.floor((now-then)/125)
    const moved=distance>=spacing||release&&distance>=1
    if(!moved&&(release||!local||elapsed<1))return
    const id=at(latest.clientX,latest.clientY,distance===0?vertex:undefined)
    const resume=moved||off,passes=resume?1:Math.min(elapsed,4,budget)
    let result
    if(id!=null){
      const steps=off?1:Math.min(budget,Math.round(distance/spacing))
      for(let i=1;i<steps;i++){
        const v=at(last.clientX+dx*i/steps,last.clientY+dy*i/steps)
        if(v!=null)result=dab(v)??result
      }
      result=dab(id,passes)??result
    }
    vertex=id;off=id==null;cursor(id)
    then=resume||off||elapsed>passes?now:then+passes*125
    last=latest
    preview(result)
  }
  function advance(release=false){
    if(!valid())return finish()
    try{sample(view.performance.now(),release)}
    catch(error){finish();notify(error.message,true);return}
    if(release||!valid())finish(!release)
    else frame=view.requestAnimationFrame(()=>advance())
  }
  ctx.view.stop();orbit.enabled=false
  if(event.isTrusted)target.setPointerCapture(pointerId)
  view.addEventListener('pointerdown',e=>{if(e.pointerId!==pointerId)finish()},opts)
  view.addEventListener('pointermove',e=>{if(e.pointerId===pointerId)latest=e},opts)
  view.addEventListener('pointerup',e=>{
    if(e.pointerId!==pointerId)return
    latest=e;advance(true)
  },opts)
  for(const type of ['pointercancel','lostpointercapture'])view.addEventListener(type,e=>{
    if(e.pointerId===pointerId)finish()
  },opts)
  view.addEventListener('blur',()=>finish(),{signal:events.signal})
  doc.addEventListener('visibilitychange',()=>{if(doc.hidden)finish()},opts)
  view.addEventListener('keydown',e=>{
    e.stopImmediatePropagation();e.preventDefault()
    if(e.key==='Escape')finish()
  },opts)
  try{
    const result=dab(vertex)
    if(!result&&local)notify(ctx.precision.brush.mode==='Restore'?'No local smoothing to restore here.':'This spot is already smooth.')
    preview(result)
    if(!valid()){finish();return}
    frame=view.requestAnimationFrame(()=>advance())
    return finish
  }catch(error){finish();notify(error.message,true)}
}
