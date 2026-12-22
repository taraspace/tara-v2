// One active wizard per origin. Keep the graph and its files in the same
// transaction, but never read or rewrite large attachments for chat updates.
function open(){
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open('humanoit.wizard',1)
    request.onupgradeneeded=()=>request.result.createObjectStore('wizard')
    request.onerror=()=>reject(request.error)
    request.onsuccess=()=>resolve(request.result)
  })
}

async function access(mode,run){
  const db=await open()
  try{
    return await new Promise((resolve,reject)=>{
      const tx=db.transaction('wizard',mode)
      const store=tx.objectStore('wizard')
      const current=store.get('current')
      let result,failure
      current.onsuccess=()=>{
        try{result=run(store,current.result)}
        catch(error){failure=error;tx.abort()}
      }
      tx.oncomplete=()=>resolve(result)
      tx.onabort=()=>reject(failure||tx.error||Error('Cannot access the saved wizard.'))
    })
  }finally{db.close()}
}

function attachments(state){
  const ids=new Set(Object.keys(state.images))
  for(const node of Object.values(state.nodes))if(node.scanId)ids.add(node.scanId)
  return ids
}

export async function loadWizard(){
  const snapshot=await access('readonly',(store,state)=>{
    if(!state)return null
    const blobs=new Map()
    for(const id of attachments(state)){
      const request=store.get(id)
      request.onsuccess=()=>blobs.set(id,request.result)
    }
    return {state,blobs}
  })
  if(snapshot)for(const blob of snapshot.blobs.values()){
    if(!(blob instanceof Blob))throw Error('A saved wizard attachment is missing.')
  }
  return snapshot
}

export function saveWizard(previous,state,blobs=new Map()){
  return access('readwrite',(store,current)=>{
    // IndexedDB serializes overlapping read/write transactions across tabs.
    if(current?.id!==previous?.id||current?.revision!==previous?.revision)
      throw new DOMException('This wizard changed in another tab. Reload to continue.','ConflictError')
    if(current?.id===state.id&&state.revision<=current.revision)
      throw Error('The wizard revision must advance before saving.')
    const before=current?attachments(current):new Set()
    const after=attachments(state)
    for(const id of before)if(!after.has(id))store.delete(id)
    for(const id of after){
      if(before.has(id))continue
      const blob=blobs.get(id)
      if(!(blob instanceof Blob))throw Error('An attachment is missing. Add it again before saving.')
      store.add(blob,id)
    }
    store.put(state,'current')
  })
}
