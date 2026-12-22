// The live viewport still owns the atlas, motion rig and dense buffers.
// Structured clone keeps the shared views of a backing buffer together.
export async function runtimeZip(files,bake,fibers,{signal,scalp}={}){
  signal?.throwIfAborted()
  const {rig,fiberLocks,optics,cards,exposure,clusters:{seams,representatives}}=bake
  const {keys,sourceLocks,ids,inner,shade,out}=fibers
  const job={files,bake:{rig,fiberLocks,optics,cards,exposure,seams,representatives},
    scalp:scalp&&{data:scalp.data,w:scalp.w,h:scalp.h},
    fibers:{keys,sourceLocks,ids,inner,shade,out}}
  // The headless Node exporter has no browser worker pool.
  if(typeof Worker==='undefined'&&typeof window==='undefined'){
    const {buildRuntimeZip}=await import('./runtime-worker.js')
    signal?.throwIfAborted()
    return buildRuntimeZip(job)
  }
  const worker=new Worker(new URL('./runtime-worker.js',import.meta.url),{type:'module',name:'Hair runtime export'})
  let abort
  try{
    return await new Promise((resolve,reject)=>{
      abort=()=>reject(signal.reason)
      signal?.addEventListener('abort',abort,{once:true})
      worker.onerror=e=>reject(Error(e.message||'Runtime hair exporter failed'))
      worker.onmessageerror=()=>reject(Error('Could not read the runtime package'))
      worker.onmessage=({data})=>{
        if(data.bytes instanceof Uint8Array&&data.bytes.length)resolve(data.bytes)
        else reject(Error(data.error||'Empty runtime package'))
      }
      worker.postMessage(job)
    })
  }finally{
    signal?.removeEventListener('abort',abort)
    worker.terminate()
  }
}
