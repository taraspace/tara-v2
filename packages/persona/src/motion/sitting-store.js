// Long takes have a separate bounded cache so they cannot evict the
// artist's short dynamic loops. Each section commits atomically.
import {lockMotionLength,packLockMotion,unpackLockMotion} from '../hair-studio/locks/codec.js'
import {validFan,validFans} from './preview-fan.js'
import {validKnitTrack} from './preview-layout.js'

const limit=8*1024**3
function size(value){
  if(!value||typeof value!=='object')return 0
  if(ArrayBuffer.isView(value))return value.byteLength
  return Object.values(value).reduce((sum,x)=>sum+size(x),0)
}
function open(){
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open('forma.seated-preview',1)
    req.onupgradeneeded=()=>{
      req.result.createObjectStore('pages')
      req.result.createObjectStore('sizes')
    }
    req.onsuccess=()=>resolve(req.result)
    req.onblocked=req.onerror=()=>reject(Error('Preview storage unavailable'))
  })
}
// Quantize each position stream to 0.05 mm, falling back to the source
// representation for data outside a normal seated model's bounds.
function pack(p){
  const values=new Int16Array(p.length)
  for(let i=0;i<p.length;i++){
    const value=Math.round((p[i]-(i%3===1?.8:0))*20000)
    if(!Number.isFinite(value)||Math.abs(value)>32767)return p
    values[i]=value
  }
  return values
}
function unpack(p,target){
  if(!(p instanceof Int16Array))return p
  const values=target??new Float32Array(p.length)
  for(let i=0;i<p.length;i++)values[i]=p[i]/20000+(i%3===1?.8:0)
  return values
}
function bodyRecord({samples,layouts},canonical){
  return {samples:samples.map(s=>{
    const positions=s.positions.map(p=>{
      const encoded=pack(p)
      if(canonical)unpack(encoded,p)
      return encoded
    })
    const key={...s,positions}
    if(canonical){delete key.motion;delete key.support}
    delete key.fan
    return key
  }),layouts}
}

// Fit locks against precisely the same dressed surfaces on first build
// and on a later hair-only rebuild. These arrays belong to the section
// worker, never the editor's actor or the original animation.
export function prepareStreamBody(data){
  if(!data.bodyCached)data.packedBody=bodyRecord(data,true)
}

// The cold display consumes the same quantized motion as a reopened page.
// Quantization only touches display copies. The full precision state and
// the exact terminal support field continue into the next solver interval.
export function packStreamHair({samples},rig){
  return samples.map(({motion})=>{
    const packet=packLockMotion(motion,rig)
    unpackLockMotion(packet,motion)
    return packet
  })
}
export function sittingCache(key,hair,budget=limit){
  let offline=false,reusable=0
  async function transaction(mode,fn){
    if(offline)return
    let db
    try{
      db=await open()
      const tx=db.transaction(['pages','sizes'],mode)
      const result=fn(tx.objectStore('pages'),tx.objectStore('sizes'))
      await new Promise((resolve,reject)=>{
        tx.oncomplete=resolve
        tx.onabort=()=>reject(tx.error)
      })
      return result?.result
    }catch(error){
      console.warn('Using in-memory seated preview',error)
      offline=true
    }finally{db?.close()}
  }
  return {
    get offline(){return offline},
    get reusable(){return reusable},
    async coverage(anchored=false){
      const rows=await transaction('readonly',(_,sizes)=>sizes.getAll())??[]
      const own=rows.filter(row=>row.key===key)
      // Another hairstyle can use the body pages but still owns its own
      // motion and checkpoints. Count each matching body exactly once.
      const present=new Map()
      reusable=0
      for(const row of own){
        const track=hair&&row.tracks?.find(t=>t.key===hair)
        const bytes=(row.bodyBytes??row.bytes)+(track?.bytes??0)
        reusable+=bytes
        if(!hair||track&&(!anchored||track.anchored))present.set(row.id,bytes)
      }
      return present
    },
    async room(){
      try{
        const {quota,usage}=await navigator.storage.estimate()
        return Math.min(limit,Math.max(0,quota-usage)*.85)
      }catch{return limit}
    },
    limit:budget,
    async checkpoint(id){
      const value=await transaction('readonly',pages=>pages.get([key,id,'hair',hair]))
      if(value?.hair===hair)return value.checkpoint
    },
    async read(id,withHair=true){
      let locks
      const value=await transaction('readonly',pages=>{
        if(hair&&withHair)locks=pages.get([key,id,'hair',hair])
        return pages.get([key,id])
      })
      if(!value?.samples?.length||!value.layouts?.length||!validKnitTrack(value.samples,value.layouts))return
      for(const sample of value.samples)sample.positions=sample.positions.map(p=>unpack(p))
      if(hair){
        value.bodyCached=true
        const page=locks?.result
        if(page?.hair===hair&&page.checkpoint&&page.motion?.length===value.samples.length&&
            page.support?.length===value.samples.length){
          // A truncated track must not attach even its first key. Return
          // only the dressed body so the missing hair can be rebuilt.
          if(page.fan!==undefined&&(!Array.isArray(page.fan)||page.fan.length!==value.samples.length||
            page.motion.some((packet,i)=>!validFan(page.fan[i],lockMotionLength(packet)))))return value
          value.checkpoint=page.checkpoint
          value.samples.forEach((s,i)=>{
            s.motion=unpackLockMotion(page.motion[i])
            s.support=page.support[i]
            if(page.fan)s.fan=page.fan[i]
          })
        }
      }
      return value
    },
    async write(id,{samples,layouts,checkpoint,bodyCached,packedBody,packedMotion},protect=false,rebuild=false){
      if(offline)return
      // An older parked decoder can resume while a replacement is baking.
      // Keep tracks keyed by fit, and never downgrade an anchored page
      // with the result of a cold seek from a different worker.
      const locks=hair&&{hair,checkpoint,motion:packedMotion,support:samples.map(s=>s.support)}
      if(locks){
        if(!validFans(samples))throw Error('Invalid lock fan track')
        if(samples[0]?.fan){
          if(packedMotion?.length!==samples.length||packedMotion.some(p=>lockMotionLength(p)!==samples[0].motion.length))
            throw Error('Lock fan does not match motion packet')
          locks.fan=samples.map(s=>s.fan)
        }
      }
      const hairBytes=size(locks)
      let data=bodyCached?null:packedBody??bodyRecord({samples,layouts},!!hair),bytes
      let trimmed=[]
      let accepted=true
      await transaction('readwrite',(pages,sizes)=>{
        const all=sizes.getAll()
        all.onsuccess=()=>{
          const old=all.result.find(row=>row.key===key&&row.id===id)
          const match=hair&&old?.tracks?.find(t=>t.key===hair)
          if(match?.anchored&&!checkpoint?.anchored&&!rebuild){
            bytes=old.bodyBytes+match.bytes
            return
          }
          let bodyBytes=bodyCached&&!rebuild&&old?.bodyBytes
          if(!bodyBytes){
            data??=bodyRecord({samples,layouts},!!hair)
            bodyBytes=size(data)
          }
          const saved=Date.now()
          bytes=bodyBytes+hairBytes
          const prior=old?.tracks?.filter(t=>t.key!==hair)??[]
          const tracks=rebuild?[]:prior
          if(hair)tracks.unshift({key:hair,bytes:hairBytes,saved,anchored:!!checkpoint.anchored})
          const row={key,id,bodyBytes,saved,tracks,bytes:bodyBytes+tracks.reduce((sum,t)=>sum+t.bytes,0)}
          const others=all.result.filter(r=>r!==old)
          let excess=row.bytes+others.reduce((sum,r)=>sum+r.bytes,0)-budget
          // Protect the requested take. First remove unrelated takes and
          // stale variants. A full bake must fit without evicting itself.
          const pagesToDrop=[],tracksToDrop=[],edited=new Set()
          if(rebuild)for(const t of prior)tracksToDrop.push([key,id,'hair',t.key])
          if(excess>0)others.sort((a,b)=>a.saved-b.saved)
          for(const r of others){
            if(excess<=0)break
            if(r.key===key)continue
            pagesToDrop.push(r);excess-=r.bytes
          }
          if(excess>0){
            const variants=[row,...others.filter(r=>r.key===key)].flatMap(r=>
              (r.tracks??[]).filter(t=>t.key!==hair).map(t=>({r,t})))
            for(const {r,t} of variants.sort((a,b)=>a.t.saved-b.t.saved)){
              if(excess<=0)break
              r.tracks.splice(r.tracks.indexOf(t),1)
              r.bytes-=t.bytes;excess-=t.bytes
              tracksToDrop.push([key,r.id,'hair',t.key]);edited.add(r)
            }
          }
          if(!protect)for(const r of others){
            if(excess<=0)break
            if(r.key!==key)continue
            pagesToDrop.push(r);excess-=r.bytes
            trimmed.push(r.id)
          }
          if(excess>0){accepted=false;return}
          for(const k of tracksToDrop)pages.delete(k)
          for(const r of pagesToDrop){
            edited.delete(r)
            pages.delete([r.key,r.id]);sizes.delete([r.key,r.id])
            if(r.hair)pages.delete([r.key,r.id,'hair'])
            for(const t of r.tracks??[])pages.delete([r.key,r.id,'hair',t.key])
          }
          for(const r of edited)if(r!==row)sizes.put(r,[key,r.id])
          if(data)pages.put(data,[key,id])
          if(locks)pages.put(locks,[key,id,'hair',hair])
          sizes.put(row,[key,id])
        }
      })
      if(accepted&&!offline)return {bytes,trimmed}
    }
  }
}
