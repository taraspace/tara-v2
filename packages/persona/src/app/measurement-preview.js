import {attachPack} from '../platform/pack-reader.js'
// One native solver per editor. Keep at most one running sample and the
// latest requested targets. The main solver owns releases, undo and saves.
export function measurementPreview(){
  let worker,ready=false,active,queued,sequence=0
  function fail(error){
    worker?.terminate()
    ready=false
    console.warn('Using synchronous body measurement fitting.',error.message)
    const latest=queued??active
    queued=active=null
    latest?.draw(null)
  }
  function submit(job){
    active=job
    worker.postMessage(job.input)
  }
  function warm(){
    if(worker||typeof Worker==='undefined')return
    try{
      worker=attachPack(new Worker(new URL('../epic/measurement-worker.js',import.meta.url),{type:'module'}))
      worker.onmessage=({data})=>{
        if(data.error)return fail(Error(data.error))
        if(data.ready){ready=true;return}
        const finished=active
        active=null
        if(queued){submit(queued);queued=null}
        if(finished?.input.id===data.id)finished.draw(data)
      }
      worker.onerror=worker.onmessageerror=fail
      worker.postMessage({root:new URL(import.meta.env.BASE_URL,document.baseURI).href})
    }catch(error){fail(error)}
  }
  function request(gesture,model,targets,{stableFat,fatOnly},draw){
    const prior=model.rest?.measurementPrior
    if(!ready||!prior)return false
    const id=gesture.id??=++sequence
    const anchor=fatOnly?model.rest.measurementAnchor:undefined
    const job={input:{id,prior,initial:model.raw,targets:{...targets},stableFat,anchor},draw}
    if(active)queued=job
    else submit(job)
    return true
  }
  return {warm,request,cancel(){queued=null}}
}
