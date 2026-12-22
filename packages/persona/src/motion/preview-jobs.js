// One editor, one foreground playback request. A job owns its worker from
// the first cache lookup through decoding. Leaving a view releases only its
// connection. No DOM, scene objects or editor callbacks live on a parked job.
export function previewJobs(spawn,{parallel=2,warm=2,queued=3,canReuse=()=>true}={}){
  const jobs=new Map(),waiting=[],idle=new Set()
  let running=0

  function forget(job){
    if(jobs.get(job.key)===job)jobs.delete(job.key)
    idle.delete(job)
    if(job.worker){
      if(!job.ready)running--
      job.controller.abort()
      job.worker.terminate()
      job.worker=null
    }else{
      const i=waiting.indexOf(job)
      if(i>=0)waiting.splice(i,1)
    }
    job.input=null
  }
  function park(job){
    if(job.client||!job.ready)return
    idle.add(job)
    while(idle.size>warm)forget(idle.values().next().value)
  }
  function fail(job,error){
    const client=job.client
    forget(job)
    if(client)queueMicrotask(()=>{if(job.client===client)client.onerror(error)})
    else if(error.name!=='AbortError')console.warn('Background preview failed',error)
    pump()
  }
  function start(job){
    // A worker can outlive its tab in the editor. Only a foreground,
    // user-initiated request may open a Companion dialog.
    job.controller=new AbortController()
    const worker=job.worker=spawn({signal:job.controller.signal,interactive:()=>!!job.client?.interactive})
    running++
    worker.onerror=e=>{if(job.worker)fail(job,Error(e.message||'Dynamic worker failed'))}
    worker.onmessageerror=()=>{if(job.worker)fail(job,Error('Could not read dynamic preview data'))}
    worker.onmessage=({data})=>{
      if(!job.worker)return
      if(data.error)return fail(job,data.name==='AbortError'?new DOMException(data.error,'AbortError'):Error(data.error))
      if(data.ready){
        job.ready=data
        running--
        park(job)
        pump()
      }else if(data.progress!=null)job.progress=data
      else if(data.coverage&&job.ready)job.ready.coverage=data.coverage
      job.client?.onmessage({data})
    }
    worker.postMessage(job.input)
    job.input=null
  }
  function pump(){
    while(running<parallel&&waiting.length){
      const job=waiting.shift()
      try{start(job)}catch(error){fail(job,error)}
    }
  }
  function acquire(key,create,rebuild=false,{interactive=true}={}){
    let job=jobs.get(key)
    if(job&&(rebuild||job.ready&&!canReuse(job.ready))){
      // A playing loop can stay on screen until its replacement succeeds.
      if(!job.client)forget(job)
      job=null
    }
    if(!job){
      const {input,face}=create()
      // postMessage snapshots immediately. Queued jobs need the same
      // isolation from edits, including mutable fitted buffers.
      job={key,face,input:running<parallel?input:structuredClone(input)}
      jobs.set(key,job)
    }
    idle.delete(job)
    const client=job.client={
      interactive,
      get ready(){return !!job.ready},
      get queued(){return !!job.input},
      get face(){return job.face},
      set face(value){job.face=value},
      postMessage(data,transfer){job.worker.postMessage(data,transfer)},
      release(cancel=false){
        if(job.client!==client)return
        job.client=null
        if(jobs.get(key)!==job||cancel&&!job.ready)forget(job)
        else park(job)
        pump()
      }
    }
    // Rejoin at the latest progress point. A warm decoder needs just a
    // frame request, even when both solve slots are occupied.
    if(job.ready||job.progress){
      const data=job.ready?{...job.ready,restored:true}:job.progress
      queueMicrotask(()=>{if(job.client===client)client.onmessage({data})})
    }
    if(job.input){
      const i=waiting.indexOf(job)
      if(i>=0)waiting.splice(i,1)
      waiting.unshift(job)
      pump()
      // Bound queued snapshots. Prefer the current request and never
      // interrupt a running solve to make room for another clip.
      if(waiting.length>queued)forget(waiting.pop())
    }
    return client
  }
  return {acquire}
}
