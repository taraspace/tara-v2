// Disposable geometry only. Never open the project, hairstyle or motion databases.
const capacity=128*1024*1024
const maxEntries=12

function open(){
  return new Promise((resolve,reject)=>{
    let blocked=false
    const request=indexedDB.open('forma.hair-locks',1)
    request.onupgradeneeded=()=>{
      request.result.createObjectStore('usage')
      request.result.createObjectStore('geometry')
    }
    request.onerror=()=>reject(request.error)
    request.onblocked=()=>{
      blocked=true
      reject(Error('Hair cache is blocked'))
    }
    request.onsuccess=()=>blocked?request.result.close():resolve(request.result)
  })
}

async function transaction(run){
  const db=await open()
  try{
    return await new Promise((resolve,reject)=>{
      const tx=db.transaction(['usage','geometry'],'readwrite')
      tx.onabort=()=>reject(tx.error||Error('Hair cache write failed'))
      try{
        const result=run(tx.objectStore('usage'),tx.objectStore('geometry'))
        tx.oncomplete=()=>resolve(result?.result)
      }catch(error){tx.abort();reject(error)}
    })
  }finally{db.close()}
}

// Atlas, frame and cluster data contain shared references. Count each backing
// buffer once for both the transfer list and the storage budget.
export function bakeStorage(value){
  const seen=new Set(),buffers=[]
  let bytes=0
  function visit(v){
    if(v==null)return
    if(typeof v!=='object'){
      bytes+=typeof v==='string'?v.length*2:8
      return
    }
    if(ArrayBuffer.isView(v))v=v.buffer
    if(seen.has(v))return
    seen.add(v)
    if(v instanceof ArrayBuffer){
      bytes+=v.byteLength
      buffers.push(v)
    }else{
      bytes+=32
      for(const child of Array.isArray(v)?v:Object.values(v))visit(child)
    }
  }
  visit(value)
  return {buffers,bytes}
}

export async function loadLocks(key){
  const row=await transaction((usage,geometry)=>{
    const read=geometry.get(key)
    read.onsuccess=()=>{
      if(read.result)usage.put({key,bytes:read.result.bytes,time:Date.now()},key)
    }
    return read
  })
  return row?.bake
}

// The directory is tiny, so scan it without ever reading unrelated atlases.
// Publication and eviction commit together. A quota error rolls both back.
export function expiredLocks(rows,key,bytes){
  let used=bytes,count=1
  const expired=[]
  for(const row of rows.sort((a,b)=>b.time-a.time)){
    if(row.key===key)continue
    used+=row.bytes
    if(++count>maxEntries||used>capacity)expired.push(row.key)
  }
  return expired
}

export async function saveLocks(key,bake,bytes){
  if(bytes>capacity)throw Error('Hairstyle exceeds the lock cache budget')
  await transaction((usage,geometry)=>{
    const rows=usage.getAll()
    rows.onsuccess=()=>{
      for(const id of expiredLocks(rows.result,key,bytes)){
        usage.delete(id)
        geometry.delete(id)
      }
    }
    geometry.put({bake,bytes},key)
    usage.put({key,bytes,time:Date.now()},key)
  })
}
