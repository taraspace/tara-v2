const revision=5
const pending=new Map()
const fields=['out','ids','keys','holds','zones','sourceLocks','inner','wisps']
const encoder=new TextEncoder()

async function digest(bytes){
  const hash=await crypto.subtle.digest('SHA-256',bytes)
  return Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,'0')).join('')
}

// Only data consumed by buildLocks enters the key. Never hash a Three object,
// pigment or project identity. Hash views, not their entire backing buffers.
export async function lockKey(input,version){
  const hashes=await Promise.all(fields.map(async name=>{
    const array=input[name]
    if(array==null)return null
    return [name,array.constructor.name,array.length,await digest(array)]
  }))
  return digest(encoder.encode(JSON.stringify([revision,version,input.cut,hashes])))
}

function start(key,input,rebuild){
  const worker=new Worker(new URL('./worker.js',import.meta.url),{type:'module',name:'Hair lock generation'})
  const job={worker,key,rebuild,clients:new Set(),progress:.04}
  pending.set(key,job)
  function notify(error,bake){
    for(const client of [...job.clients])client(error,bake)
  }
  worker.onerror=e=>notify(Error(e.message||'Hair worker failed'))
  worker.onmessageerror=()=>notify(Error('Could not read generated hair locks'))
  worker.onmessage=({data})=>{
    if(data?.error)return notify(Error(data.error))
    if(data?.bake?.key===key)return notify(null,data.bake)
    if(!Number.isFinite(data?.progress))return notify(Error('Unexpected hair worker result'))
    // Only the generator reports progress after the IndexedDB lookup.
    job.generating=true
    job.progress=data.progress
    notify()
  }
  try{worker.postMessage({key,input,rebuild},fields.flatMap(k=>input[k]?[input[k].buffer]:[]))}
  catch(error){stop(job);throw error}
  return job
}

function stop(job){
  if(pending.get(job.key)===job)pending.delete(job.key)
  job.worker.onerror=job.worker.onmessageerror=job.worker.onmessage=null
  job.worker.terminate()
}

export async function prepareLocks(source,{signal,onProgress,rebuild=false}={}){
  signal?.throwIfAborted()
  // Capture the exact fit before yielding. Its owner may edit or release the
  // original arrays at any point, including while computing the SHA digests.
  const input={cut:source.cut}
  for(const name of fields)if(source[name]!=null)input[name]=source[name].slice()
  onProgress?.(0)
  signal?.throwIfAborted()
  const versions=import.meta.env?await import('virtual:dynamic-version'):{default:'node'}
  const key=await lockKey(input,versions.lockVersion??versions.default)
  signal?.throwIfAborted()
  let job=pending.get(key)
  if(!job||(rebuild&&!job.rebuild))job=start(key,input,rebuild)
  // Two identical views can share a bake, but each owns its returned buffers
  // and cancellation. Only the last client cancels the underlying worker.
  return new Promise((resolve,reject)=>{
    const abort=()=>finish(signal.reason)
    function finish(error,bake){
      if(!job.clients.delete(update))return
      signal?.removeEventListener('abort',abort)
      if(!job.clients.size)stop(job)
      if(bake)resolve(bake)
      else reject(error)
    }
    function update(error,bake){
      if(!job.clients.has(update))return
      if(error)return finish(error)
      try{
        onProgress?.(bake?1:job.progress,!!job.generating)
        if(bake&&job.clients.has(update))finish(null,job.clients.size>1?structuredClone(bake):bake)
      }catch(e){finish(e)}
    }
    job.clients.add(update)
    signal?.addEventListener('abort',abort,{once:true})
    update()
  })
}
