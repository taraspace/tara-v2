// The launcher reads browser saves before loading the character engine.
let dbPromise
function database(){
  dbPromise??=new Promise((resolve,reject)=>{
    const q=indexedDB.open('forma.library',1)
    q.onupgradeneeded=()=>{for(const key of ['projects','assets'])q.result.createObjectStore(key)}
    q.onsuccess=()=>resolve(q.result)
    q.onerror=()=>reject(q.error)
  })
  return dbPromise
}
export async function tx(table,mode,fn,extra=[]){
  const db=await database()
  return new Promise((resolve,reject)=>{
    const t=db.transaction([table,...extra],mode),q=fn(t.objectStore(table),t)
    t.oncomplete=()=>resolve(q.result)
    t.onabort=t.onerror=()=>reject(t.error||Error('Cannot access the project library'))
  })
}
export async function listProjects(){return (await tx('projects','readonly',t=>t.getAll())).sort((a,b)=>b.updated-a.updated)}
