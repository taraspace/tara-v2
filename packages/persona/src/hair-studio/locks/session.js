import {fiberKey} from '../trim.js'
import {prepareLocks} from './prepare.js'
import {hybridHair} from './render.js'

// Derive every downstream representation from the final fitted and trimmed
// paths. An archive's IDs refer to the original file, never the draw order.
export function lockInput(base,style,fibers){
  const {out,ids,inner}=fibers
  const keys=new Uint32Array(ids.length)
  const sourceLocks=base.renderLockId&&new Int32Array(ids.length)
  const wisps=base.wispStart==null?undefined:new Uint8Array(ids.length)
  for(let i=0;i<ids.length;i++){
    keys[i]=fiberKey(base,ids.length,i)
    if(sourceLocks)sourceLocks[i]=base.renderLockId[keys[i]]
    if(wisps)wisps[i]=ids[i]>=base.wispStart?1:0
  }
  return {out,ids,keys,inner,sourceLocks,wisps,holds:style.holds,zones:style.zones,cut:base.cut}
}

// One session per viewport. The previous valid result stays visible during
// explicit regeneration. A new haircut invalidates all in-flight callbacks.
export function lockSession(root,ready,prepare=prepareLocks,render=hybridHair){
  let fit,job,timer,hybrid,bake,status={phase:'idle'}
  const listeners=new Set()
  function publish(s){
    status=s
    for(const {fn} of listeners){
      if(status!==s)break // An observer may have rebound the viewport.
      fn(s)
    }
  }
  function cancel(){
    clearTimeout(timer);timer=null
    const old=job;job=null
    old?.controller.abort()
  }
  function bind(next){
    cancel()
    hybrid?.dispose();hybrid=bake=null
    fit=next
    publish({phase:'idle'})
  }
  function ensure({rebuild=false}={}){
    if(!fit)return Promise.reject(Error('Show and fit the hairstyle before preparing locks.'))
    if(job&&(!rebuild||job.rebuild))return job.promise
    if(bake&&!rebuild)return Promise.resolve(bake)
    cancel()
    const {base,current,fibers,scalp,contact}=fit
    const controller=new AbortController(),start=performance.now()
    const {signal}=controller
    const task=job={controller,rebuild}
    const onProgress=(progress,generating=false)=>{
      if(job===task)publish({phase:'building',progress,generating})
    }
    // prepare can report progress synchronously. Establish the promise
    // before any observer can rejoin or replace this job.
    task.promise=Promise.resolve().then(async()=>{
      try{
        signal.throwIfAborted()
        const result=await prepare(lockInput(base,current,fibers),{signal,rebuild,onProgress})
        signal.throwIfAborted()
        const previous=hybrid,prior=bake,visible=previous?.mesh.visible
        const replacement=render(result,fibers,scalp,contact,base.wispStart)
        if(signal.aborted){replacement.dispose();signal.throwIfAborted()}
        // Rendering the first frame can fail after geometry creation.
        // Commit only after the viewport has accepted the replacement.
        if(previous)previous.mesh.visible=false
        hybrid=replacement;bake=result
        try{
          root.add(hybrid.mesh)
          signal.throwIfAborted()
          ready()
          signal.throwIfAborted()
        }catch(error){
          if(hybrid===replacement){
            hybrid=previous;bake=prior
            if(previous)previous.mesh.visible=visible
            replacement.dispose()
          }else previous?.dispose() // Rebound during ready, never resurrect the old fit.
          throw error
        }
        previous?.dispose()
        publish({phase:'ready',cached:result.cached,elapsed:performance.now()-start,stats:hybrid.stats,
          parents:result.rig.parentCount})
        signal.throwIfAborted()
        return result
      }catch(e){
        signal.throwIfAborted()
        if(job===task)publish({phase:'error',message:e.message})
        throw e
      }finally{if(job===task)job=null}
    })
    return task.promise
  }
  function schedule(){
    if(!fit||timer||job||bake||status.phase==='error'||typeof Worker==='undefined')return
    timer=setTimeout(()=>{timer=null;ensure().catch(()=>{})},125)
  }
  function watch(fn,signal){
    if(signal?.aborted)return
    const entry={fn,remove(){
      signal?.removeEventListener('abort',entry.remove)
      listeners.delete(entry)
    }}
    listeners.add(entry)
    signal?.addEventListener('abort',entry.remove,{once:true})
    fn(status)
  }
  return {ensure,bind,schedule,watch,get status(){return status},get bake(){return bake},get view(){return hybrid},
    dispose(){for(const entry of listeners)entry.remove();bind(null)}}
}
