// The browser retains only an encrypted grant for this editor origin. The
// running local service still decides whether it is valid on every request.
const preference='humanoit.remember-companion'
const duration=12*60*60*1000
const encode=text=>new TextEncoder().encode(text)
const params=({iv,id,expires})=>({name:'AES-GCM',iv,additionalData:encode(JSON.stringify([location.origin,id,expires]))})
// Legacy services and temporary approvals still have a limited lifetime.
export const newGrant=(token,permanent)=>({token,id:crypto.randomUUID(),expires:permanent?null:Date.now()+duration})
export const validGrant=grant=>!!grant&&(grant.expires===null||grant.expires>Date.now())
export function rememberPreference(value){
  try{
    if(value!==undefined)localStorage.setItem(preference,value?'yes':'no')
    return localStorage.getItem(preference)!=='no'
  }catch{return false}
}

let database
async function access(mode,run){
  const db=await (database??=new Promise((resolve,reject)=>{
    const request=indexedDB.open('humanoit.companion',1)
    request.onupgradeneeded=()=>request.result.createObjectStore('access')
    request.onsuccess=()=>resolve(request.result)
    request.onerror=()=>reject(request.error)
  }))
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('access',mode)
    const request=run(tx.objectStore('access'))
    tx.oncomplete=()=>resolve(request?.result)
    tx.onabort=()=>reject(tx.error)
  })
}

// Order encryption and deletion too. A disconnect during encryption must
// leave no saved grant. A stale tab cannot erase a newer approval.
let writing=Promise.resolve()
function edit(run){
  const result=writing.then(run)
  writing=result.catch(()=>{})
  return result
}
export function forgetGrant(id){
  return edit(()=>access('readwrite',store=>{
    if(!id)return store.delete('grant')
    const current=store.get('grant')
    current.onsuccess=()=>{if(current.result?.id===id)store.delete('grant')}
  })).catch(()=>{})
}
export function saveGrant({token,id,expires}){
  return edit(async()=>{
    const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
    const iv=crypto.getRandomValues(new Uint8Array(12))
    const data=await crypto.subtle.encrypt(params({iv,id,expires}),key,encode(token))
    if(rememberPreference())await access('readwrite',store=>store.put({key,iv,data,id,expires},'grant'))
  })
}
export async function loadGrant(){
  await writing
  const record=await access('readonly',store=>store.get('grant'))
  if(!record)return
  const {key,id,expires,data}=record
  if(id&&(expires===null||Number.isSafeInteger(expires)&&expires>Date.now()&&expires<=Date.now()+duration)&&!key?.extractable){
    try{
      const bytes=await crypto.subtle.decrypt(params(record),key,data)
      const token=new TextDecoder().decode(bytes)
      if(/^[-\w]{43}$/.test(token))return {token,id,expires}
    }catch{/* An unreadable or altered grant requires approval again. */}
  }
  await forgetGrant(id)
}
