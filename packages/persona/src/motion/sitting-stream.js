import {sitting} from './sitting.js'
import tables from '../epic/tables.js'
import {previewKey,faceKey,previewBodyKey,previewHairKey} from './preview-store.js'
import {joinSections,previewDecoder} from './preview-decode.js'
import {samePreviewLayout} from './preview-layout.js'
import {faceReference,refitPreviewFace} from './preview-face.js'
import {packStreamHair,prepareStreamBody,sittingCache} from './sitting-store.js'
import {streamHair,joinStreamHair} from './sitting-hair.js'

// Each interval has its own disk record and a single trailing interpolation
// key. Retain a small window in memory, in playback order, in either direction.

async function fetchBytes(base,file){
  const r=await fetch(new URL('motion/'+file,base))
  if(!r.ok)throw Error('Could not load '+file)
  return r.arrayBuffer()
}
export async function streamSitting(input){
  const {body,base,take}=input
  const stride=take?.stride??3,span=take?15:10,count=take?.count??sitting.frames,fps=take?.fps??sitting.fps
  const chunks=Math.ceil((count-1)/(span*stride))
  const locate=index=>Math.min(chunks-1,Math.floor(index/(span*stride)))
  const wrap=k=>(k%chunks+chunks)%chunks
  const tracks={}
  if(!take)tracks.Sitting=await fetchBytes(base,'Sitting.bin')
  const digest=async data=>data&&Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)))
  const {raw,motion,bytes,feet,support,...spec}=take??sitting
  const hashes=await Promise.all([raw,motion,bytes,tracks.Sitting,input.model.skinMatrices].map(digest))
  // Keep typed arrays out of the JSON key. The Footsie revision also
  // identifies the verified support file and its baked spring curves.
  if(feet)hashes.push(await digest(feet))
  const routine=[spec,span,stride,hashes,await faceKey(input)]
  const rig=input.groom?.rig
  const fitHair=rig&&streamHair(input,fps/stride,take?.length??sitting.length)
  const key=rig?'locks:'+await previewBodyKey(input,routine):await previewKey(input,routine)
  const store=sittingCache(key,rig?'L1-support:'+await previewHairKey(input,key):undefined)
  const stored=await store.coverage(input.fullTake)
  if(input.rebuild)stored.clear()
  const room=Math.min(store.limit,store.reusable+await store.room())
  let fullTake=!!input.fullTake
  function coverage(){
    const bytes=[...stored.values()].reduce((a,b)=>a+b,0)
    const estimate=stored.size?Math.ceil(chunks*bytes/stored.size):0
    return {fullTake,done:stored.size,total:chunks,bytes,estimate}
  }
  function fallback(){
    if(!fullTake)return
    if(take&&!feet)throw Error('The whole animation could not be cached. Free browser storage or choose a shorter take.')
    fullTake=false
    self.postMessage({uncached:true})
  }
  if(store.offline||coverage().estimate>room)fallback()
  const lanes=Math.min(chunks,take?4:2,Math.max(1,Math.floor((navigator.hardwareConcurrency||4)/2)))
  const workers=Array.from({length:lanes},()=>({busy:false}))
  let cursor=locate(Math.min(count-1,Math.max(0,Math.round((input.startTime||0)*fps))))
  let direction=input.direction||1,active=false,started=false,request,header,update
  const reference=faceReference(input.model,body),prior=new WeakMap()
  const ready=new Map(),pending=new Map()
  const restored=stored.size===chunks
  function publish(){
    if(active||!ready.has(cursor)||fullTake&&stored.size<chunks)return
    // The decoder owns its own samples. Release both fitted actors and
    // their cloth/hair workspaces once every interval has committed.
    if(fullTake)for(const lane of workers){
      lane.worker?.terminate()
      lane.worker=null
    }
    active=true
    self.postMessage({ready:true,streamed:true,seated:!take,footsie:!!feet,restored,count,fps,length:take?.length??sitting.length,layouts:header,coverage:coverage(),
      hairKey:input.groom?(rig?input.groom.lockKey:'strands'):undefined,
      stats:{device:'CPU',stream:true,cached:restored,...coverage()}})
  }
  function fail(e){self.postMessage({error:e.message,stack:e.stack})}
  function bake(lane,id,start,end){
    return new Promise((resolve,reject)=>{
      const init=!lane.worker
      const worker=lane.worker??=new Worker(new URL('./section-worker.js',import.meta.url),{type:'module',name:take?'Animation section':'Sitting section'})
      worker.onerror=e=>reject(Error(e.message||'Seated worker failed'))
      worker.onmessageerror=()=>reject(Error('Could not read seated interval'))
      worker.onmessage=({data})=>{
        if(data.error){reject(Error(data.error));return}
        if(data.progress!=null){
          if(!active&&id===cursor&&!fullTake)self.postMessage({progress:Math.floor(data.progress*99)})
          return
        }
        resolve(joinSections([data],0))
      }
      worker.postMessage(init?{start,end,stream:true,tables,input:{...input,tracks,stride,groom:rig?undefined:input.groom}}:{start,end})
    })
  }
  function decode(data){
    const id=locate(data.index),local=data.index-id*span*stride
    const slot=ready.get(id)
    if(!slot){
      request=data
      if(started)self.postMessage({waiting:true})
      return
    }
    started=true
    request=null
    if(update){
      const i=Math.floor(local/stride)
      update(slot.samples[i]);update(slot.samples[i+1])
    }
    // The final key is clamped to the end of the take. It is only one
    // capture frame after the previous key, not a full three-frame span.
    const index=!take&&data.index===count-1?(slot.samples.length-1)*stride:local
    // The next interval owns the boundary key. Interpolate toward its
    // actual cloth and hair to avoid a pop when the worker changes over.
    const next=take&&ready.get(id+1)?.samples[0]
    const frame=slot.decode({...data,index,boundary:next})
    frame.index=data.index
    return frame
  }
  const compatible=layouts=>header.length===layouts.length&&layouts.every((l,i)=>samePreviewLayout(l,header[i]))
  async function load(lane,id){
    const start=id*span,end=Math.min(start+span,Math.ceil((count-1)/stride))
    const saved=stored.has(id)
    let data=(saved||rig&&!input.rebuild)&&await store.read(id,saved)
    if(data&&header&&!compatible(data.layouts))data=undefined
    const repair=saved&&!data
    const cached=!!data&&(!rig||!!data.checkpoint&&(!fullTake||data.checkpoint.anchored))
    if(!cached){
      stored.delete(id)
      if(!data)data=await bake(lane,id,start,end)
      if(rig){
        prepareStreamBody(data)
        // Await only the preceding state, after doing this page's expensive
        // body/cloth work in parallel. On seek, load a small checkpoint
        // without bringing another full actor page into the decode window.
        const before=id-1
        const prior=ready.get(before)?.checkpoint??await pending.get(before)??
          (stored.has(before)?await store.checkpoint(before):undefined)
        if(before>=0&&fullTake&&!prior?.anchored){
          // Storage may have been reclaimed since the coverage scan. Let
          // the scheduler restore the missing prefix before retrying this
          // section. Never mark a discontinuous seek as a complete take.
          if(store.offline)fallback()
          else{stored.delete(before);return}
        }
        data.checkpoint=await fitHair(data,start,prior,()=>active)
        data.packedMotion=packStreamHair(data,rig)
      }
    }
    const {samples,layouts}=data
    if(!header)header=layouts
    if(!cached&&!compatible(layouts))throw Error('Seated garment layout changed between sections')
    const view=rig?samples.map(s=>({...s})):samples
    ready.set(id,{samples:view,checkpoint:data.checkpoint,decode:previewDecoder(body,view,layouts,stride,take,start*stride,input.items)})
    if(rig){
      joinStreamHair(ready.get(take?id-1:wrap(id-1))?.samples,view,fps/stride)
      joinStreamHair(view,ready.get(take?id+1:wrap(id+1))?.samples,fps/stride)
    }
    if(cached)publish()
    if(request&&locate(request.index)===id){
      const frame=decode(request)
      self.postMessage(frame,[frame.buffer])
    }
    if(!cached){
      const result=await store.write(id,data,fullTake,input.rebuild||repair)
      if(result){
        for(const page of result.trimmed)stored.delete(page)
        stored.set(id,result.bytes)
      }
      if(!result||coverage().estimate>room)fallback()
      if(!active&&fullTake)self.postMessage({progress:Math.floor(99*stored.size/chunks),coverage:coverage()})
      else if(started)self.postMessage({coverage:coverage()})
      publish()
    }
    return data.checkpoint
  }
  function schedule(){
    const window=Array.from({length:lanes+2},(_,i)=>wrap(cursor+i*direction))
    for(const id of ready.keys())if(!window.includes(id)&&id!==wrap(cursor-direction))ready.delete(id)
    for(const lane of workers){
      if(lane.busy)continue
      // An offline whole-take bake always starts at zero. An arbitrary
      // playhead or reverse scrub must not become its initial condition.
      const chronological=rig&&fullTake&&stored.size<chunks
      let next=chronological?undefined:window.find(id=>!pending.has(id)&&!ready.has(id))
      if(next==null&&fullTake&&(!active||chronological))for(let i=0;i<chunks;i++){
        const id=chronological?i:wrap(cursor+direction*i)
        if(!stored.has(id)&&!pending.has(id)){next=id;break}
      }
      if(next==null)break
      lane.busy=true
      const job=load(lane,next)
      pending.set(next,job)
      job.then(()=>{
        pending.delete(next)
        lane.busy=false
        schedule()
      },fail)
    }
  }
  self.postMessage({progress:fullTake?Math.floor(99*stored.size/chunks):0,coverage:coverage()})
  schedule()
  return data=>{
    if(data.face){update=refitPreviewFace({...input,...data.face},reference,prior);return}
    cursor=locate(data.index)
    if(data.direction)direction=data.direction
    schedule()
    return decode(data)
  }
}
