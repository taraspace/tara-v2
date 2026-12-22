// Both contexts use the same origin. Only the page ever asks for permission.
export const workspaceLock='humanoit.active-workspace'
let database
export async function handles(run,mode='readonly'){
  const db=await (database??=new Promise((resolve,reject)=>{
    const request=indexedDB.open('humanoit.folders',1)
    request.onupgradeneeded=()=>request.result.createObjectStore('folders')
    request.onsuccess=()=>resolve(request.result)
    request.onerror=()=>reject(request.error)
  }))
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('folders',mode)
    const request=run(tx.objectStore('folders'))
    tx.oncomplete=()=>resolve(request?.result)
    tx.onabort=()=>reject(tx.error||Error('Could not store folder access.'))
  })
}
