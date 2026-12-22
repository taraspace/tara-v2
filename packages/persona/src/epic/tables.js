import {packFetch,workerPack,pageTables} from '../platform/pack-reader.js'
import {inheritedTables} from './worker-tables.js'

// Workers and the editor share the same data contract. Never import a local
// asset directly into a browser bundle.
const url='/api/humanoit/epic-tables'
async function readTables(){
  if(typeof window==='undefined'&&globalThis.process?.versions?.node){
    const loader='../../services/epic-data.mjs'
    return (await import(/* @vite-ignore */ loader)).loadTables()
  }
  if(pageTables())return pageTables()
  const response=await packFetch(url,{credentials:'same-origin',cache:'no-store'})
  if(!response.ok||!response.headers.get('content-type')?.includes('application/json'))
    throw Error('Local character data unavailable')
  return response.json()
}

// A dedicated worker can receive its first message while module evaluation
// is suspended at an await, before the importing module installs onmessage.
// Finish the local read during worker startup. The UI thread stays async.
function workerTables(){
  const request=new XMLHttpRequest()
  request.open('GET',url,false)
  request.send()
  if(request.status!==200||!request.getResponseHeader('Content-Type')?.includes('application/json'))
    throw Error('Local character data unavailable')
  return JSON.parse(request.responseText)
}

async function localClothing(){
  const {prepareLocalFiles,localBytes}=await import('../character/compatibility.js')
  const pins=await prepareLocalFiles()
  const contact='Addons/stockings/contact.txt'
  return {textiles:Object.keys(pins).filter(k=>k.startsWith('Addons/textiles/')),
    [contact]:pins[contact]?new TextDecoder().decode(await localBytes(contact)):undefined}
}
const inWorker=typeof DedicatedWorkerGlobalScope!=='undefined'&&globalThis instanceof DedicatedWorkerGlobalScope
export default import.meta.env?.HUMANOIT_PROFILE_ONLY?(inWorker?{}:await localClothing()):inWorker?(inheritedTables??(workerPack&&await workerPack)??workerTables()):await readTables()
