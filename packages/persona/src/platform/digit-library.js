import {tx} from '../app/project-library.js'

// Share the browser's recipe store with outfits, lips and faces. Distinct
// key ranges keep projects and existing foot presets intact. Thumbnails
// come from the local renderer and never enter the stored recipe.
export function digitLibrary(part,validate){
  const prefix=part+':'
  function key(id){
    if(typeof id!=='string'||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id))
      throw Error('Invalid '+part+' preset ID.')
    return prefix+id
  }
  function label(input){
    const name=typeof input==='string'?input.trim():''
    if(!name||name.length>64)throw Error('Choose a '+part+' preset name of 1 to 64 characters.')
    return name
  }
  function read(row,storageKey){
    if(!row||key(row.id)!==storageKey||!Number.isSafeInteger(row.updated)||row.updated<0)
      throw Error('Invalid saved '+part+' preset.')
    return {id:row.id,name:label(row.name),identity:validate(row.identity),updated:row.updated}
  }

  async function list(){
    const rows=[]
    await tx('assets','readonly',store=>{
      const request=store.openCursor(IDBKeyRange.bound(prefix,prefix+'~'))
      request.onsuccess=()=>{
        const cursor=request.result
        if(!cursor)return
        // Leave unreadable or newer records intact without hiding valid ones.
        try{rows.push(read(cursor.value,cursor.key))}catch{}
        cursor.continue()
      }
      return request
    })
    return rows.sort((a,b)=>b.updated-a.updated)
  }

  async function save(name,identity){
    const row={id:crypto.randomUUID(),name:label(name),identity:validate(identity),updated:Date.now()}
    await tx('assets','readwrite',store=>store.add(row,key(row.id)))
    return row
  }

  // Resolve and validate inside the same transaction as the write. Renaming
  // an old card must never bring back a preset deleted from another tab.
  async function change(id,name){
    const storageKey=key(id)
    let row,problem
    await tx('assets','readwrite',store=>{
      const request=store.get(storageKey)
      request.onsuccess=()=>{
        if(!request.result)return
        try{row=read(request.result,storageKey)}
        catch(error){problem=error;return}
        if(name===undefined)store.delete(storageKey)
        else{
          row.name=name
          row.updated=Date.now()
          store.put(row,storageKey)
        }
      }
      return request
    })
    if(problem)throw problem
    if(!row)throw Error('This '+part+' preset is no longer in your library.')
    return row
  }
  async function rename(id,name){return change(id,label(name))}
  async function remove(id){await change(id)}
  return {list,save,rename,remove}
}
