import {garmentKey,garmentURL,pulloverKey} from './cloth-host.js'

// Per-origin derived data, independent of the project and the much larger
// assembled loop. A solver sees only its wire packet, never a project ID,
// animation name, sibling garment or display material.
const limit=160*1024*1024
const encoder=new TextEncoder()
async function digest(data){
  const hash=await crypto.subtle.digest('SHA-256',encoder.encode(data))
  return Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,'0')).join('')
}

export async function solveKey(url,version,packet){
  if(version)return url+'/'+version+'/'+await digest(packet)
}

function database(){
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open('humanoit.cloth',1)
    request.onupgradeneeded=()=>{
      request.result.createObjectStore('index')
      request.result.createObjectStore('results')
    }
    request.onerror=()=>reject(request.error)
    request.onsuccess=()=>resolve(request.result)
  })
}

async function transaction(mode,start){
  const db=await database()
  try{
    return await new Promise((resolve,reject)=>{
      const tx=db.transaction(['index','results'],mode)
      tx.onabort=()=>reject(tx.error||Error('Cloth cache transaction aborted'))
      const read=start(tx.objectStore('index'),tx.objectStore('results'))
      tx.oncomplete=()=>resolve(read?.result)
    })
  }finally{db.close()}
}

async function load(key){
  const row=await transaction('readonly',(_,results)=>results.get(key))
  if(!row||typeof row.data!=='string'||await digest(row.data)!==row.hash)return
  const result=JSON.parse(row.data)
  result.stats={...result.stats,cached:true,originalSeconds:result.stats.originalSeconds??result.stats.seconds,seconds:0}
  return result
}

async function save(key,result){
  // All native output here is ASCII JSON. Never store progress, errors or
  // partial streams. Keep sizes in a small index so eviction reads no meshes.
  if(!result.stats||!(result.result||result.positions))return
  const data=JSON.stringify(result),bytes=data.length
  if(bytes>limit)return
  const hash=await digest(data)
  await transaction('readwrite',(index,results)=>{
    const all=index.getAll()
    all.onsuccess=()=>{
      let used=bytes
      for(const row of all.result.sort((a,b)=>b.saved-a.saved)){
        if(row.key===key)continue
        if(used+row.bytes<=limit){used+=row.bytes;continue}
        index.delete(row.key)
        results.delete(row.key)
      }
      index.put({key,bytes,saved:Date.now()},key)
      results.put({data,hash},key)
    }
  })
}

// A second worker or tab can join the first publication. A cancelled fit
// must never start another native process after waiting for the lock.
export async function cachedSolve(url,packet,signal,rebuild,solve,decode=value=>value,pullover=false){
  if(typeof indexedDB==='undefined')return decode(await solve())
  let key
  try{
    const versions=await import('virtual:dynamic-version')
    key=await solveKey(url,versions.clothVersions?.[url]??versions.bodyVersion,packet)
  }catch(e){console.warn('Cloth cache identity unavailable',e)}
  if(!key)return decode(await solve())
  const run=async()=>{
    // Lock the input before pairing, but publish under the backend that
    // actually ran. A first pairing or a fallback can change that backend.
    const lookup=url===garmentURL?garmentKey(key):pulloverKey(key,pullover)
    const actualKey=stats=>url===garmentURL?garmentKey(key,stats?.backend??null):
      pulloverKey(key,pullover,stats?.optimizer??null)
    if(lookup&&!rebuild){
      try{
        const result=await load(lookup)
        if(result&&actualKey(result.stats)===lookup)return decode(result)
      }catch(e){console.warn('Cloth cache read failed',e)}
    }
    signal?.throwIfAborted()
    const result=await solve()
    const decoded=decode(result)
    const actual=actualKey(result.stats)
    if(actual)try{await save(actual,result)}catch(e){console.warn('Cloth cache write failed',e)}
    return decoded
  }
  return navigator.locks?.request?navigator.locks.request('cloth.'+key,{signal},run):run()
}
