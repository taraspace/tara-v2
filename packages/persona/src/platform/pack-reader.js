import {migratedURL} from '../character/compatibility.js'
import {web} from './host.js'

// The inventory is a hint for optional assets only. Every actual read still
// goes through the verified package reader. Legacy servers have no inventory.
let available,local
export function setPackageInventory(keys){available=new Set(keys)}
export function addPackageFiles(keys){for(const key of keys)available?.add(key)}
export function hasPackageFile(key){return !available||available.has(key)}
export function usePageReader(reader){local=reader}
export function pageTables(){return local?.tables}
export function packFetch(url,init){
  if(!local){
    if(!import.meta.env?.HUMANOIT_PROFILE_ONLY)return fetch(url,init)
    const file=new URL(url,location.href)
    const path=file.origin===location.origin&&migratedURL('Addons'+file.pathname)
    return fetch(path||url,init)
  }
  const file=new URL(url,location.href)
  if(file.origin!==location.origin||file.username||file.password||file.search||file.hash||
    (init?.method&&init.method!=='GET'))throw Error('Expected a local package file.')
  return local.read(file.pathname.slice(1),init?.signal)
}
export function packImage(path,url){
  const migrated=migratedURL('Addons/'+path)
  if(migrated)return migrated
  return local?local.images?.get(path)??'data:,':url
}

// The first message to a solver supplies verified tables for in-page mode.
// Only the owner tab holds the grant. Workers request read-only routes over
// one-shot reply channels, never receiving credentials or filesystem paths.
const init='humanoit-pack-init',request='humanoit-pack-read'
export function attachPack(worker){
  if(!web||import.meta.env?.HUMANOIT_PROFILE_ONLY)return worker
  if(local){
    const reader=local
    worker.addEventListener('message',async event=>{
      if(event.data?.type!==request)return
      event.stopImmediatePropagation()
      const [port]=event.ports
      if(!port)return
      try{
        const response=await reader.read(event.data.path)
        const bytes=await response.arrayBuffer()
        port.postMessage({bytes,status:response.status,headers:[...response.headers]},[bytes])
      }catch{port.postMessage(null)}
      finally{port.close()}
    },true)
  }
  worker.postMessage({type:init,tables:local?.tables})
  return worker
}
function fromPage(path,signal){
  signal?.throwIfAborted()
  const {port1,port2}=new MessageChannel()
  return new Promise((resolve,reject)=>{
    function done(){
      port1.close()
      signal?.removeEventListener('abort',abort)
    }
    function abort(){done();reject(signal.reason)}
    signal?.addEventListener('abort',abort,{once:true})
    port1.onmessage=({data})=>{
      done()
      if(!data)return reject(Error('Cannot read the local character package.'))
      resolve(new Response(data.bytes,{status:data.status,headers:data.headers}))
    }
    self.postMessage({type:request,path},[port2])
  })
}

// Install before solver modules evaluate. No network await between handling
// init and installing the solver's own handler for the following message.
export const workerPack=web&&!import.meta.env?.HUMANOIT_PROFILE_ONLY&&typeof DedicatedWorkerGlobalScope!=='undefined'&&self instanceof DedicatedWorkerGlobalScope?
  new Promise(resolve=>{
    function receive(event){
      if(event.data?.type!==init)return
      event.stopImmediatePropagation()
      self.removeEventListener('message',receive,true)
      const {tables}=event.data
      if(tables)usePageReader({read:fromPage})
      resolve(tables)
    }
    self.addEventListener('message',receive,true)
  }):null
