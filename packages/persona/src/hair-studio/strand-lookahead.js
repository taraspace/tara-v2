// These views belong to the decoder's full outfit buffer. Transfer only
// the two channels needed for sorting and recycle them with the result.
function copyChannel(source,spare){
  if(spare?.length!==source.length)return source.slice()
  spare.set(source)
  return spare
}

// The decoder is one sample ahead. Sort that sample while the playhead
// waits. Never queue jobs or wait for a late result on the render thread.
export function strandLookahead({ids,inner,times},guideSamples){
  let worker,failed=false,busy=false,plan,slots,ticket,result
  const stats={requests:0,hits:0,misses:0}
  function dispose(){
    if(worker){
      worker.onmessage=worker.onerror=worker.onmessageerror=null
      worker.terminate()
    }
    worker=plan=slots=ticket=result=null
    busy=false
  }
  function fail(error){
    error.preventDefault?.()
    console.warn('Sorting playback hair on the main thread.',error.message)
    dispose()
    failed=true
  }
  function request(target,axis,sample,directory){
    if(busy||failed)return
    try{
      const data={axis:{x:axis.x,y:axis.y,z:axis.z},motion:copyChannel(sample.motion,result?.motion)}
      const transfer=[data.motion.buffer]
      if(!worker){
        worker=new Worker(new URL('./strand-order-worker.js',import.meta.url),{type:'module',name:'Strand playback'})
        worker.onmessage=({data})=>{busy=false;result=data}
        worker.onerror=worker.onmessageerror=fail
        data.fibers={ids,inner,times}
        data.guideSamples=guideSamples
      }
      if(target!==plan)data.plan=plan=target
      const next=directory?.length?directory:null
      if(slots!==next)data.slots=slots=next
      if(sample.contact?.length){
        data.contact=copyChannel(sample.contact,result?.contact)
        transfer.push(data.contact.buffer)
      }
      if(result){
        data.words=result.words
        transfer.push(data.words.buffer)
        result=null
      }
      busy=true
      stats.requests++
      worker.postMessage(data,transfer)
      ticket=data.axis
      return ticket
    }catch(error){fail(error)}
  }
  function consume(key,order,direction){
    if(!key||key!==ticket||!result||plan!==order.transition.target||
       order.transition.pending||direction.distanceToSquared(key)>=1e-16){
      stats.misses++
      return null
    }
    stats.hits++
    order.direct()
    order.texture.image.data.set(result.words.subarray(0,result.size*2))
    order.texture.needsUpdate=true
    return result.size
  }
  return {request,consume,dispose,stats}
}
