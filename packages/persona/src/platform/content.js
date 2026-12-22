import {directLibrary,directFile} from './library-cache.js'
import {contentFiles,localFeet,libraryItems,libraryRoute,libraryStatusRoute} from '../../services/content-catalog.mjs'
import files from '../../services/pack-files.json' with {type:'json'}
import {digest} from './web/projects.js'
import {matchesHash,supportsPackageRoute} from '../../services/package-catalog.mjs'
import {currentCompanion,localFetch} from './companion.js'
import {web} from './host.js'

// Check only the local installation. Unsupported routes on older services
// must never be probed, even when a package is missing from a saved project.
export function librarySupport(client=currentCompanion()){
  if(import.meta.env?.HUMANOIT_PROFILE_ONLY)return 'offline'
  if(!web)return 'supported'
  if(!client?.connected)return 'offline'
  return supportsPackageRoute(libraryStatusRoute,client.services.packages)?'supported':'upgrade'
}

export async function libraryStatus(item,signal){
  const support=librarySupport()
  if(support!=='supported')return support
  const result=await localFetch('packages',libraryStatusRoute,{
    signal,cache:'no-store',headers:{'X-Humanoit':item.revision}
  },{interactive:false})
  if(!result.ok)throw Error('Could not check the local content library.')
  const data=await result.json()
  if(data?.installed===false)return 'missing'
  if(data?.installed===true&&data.bytes===item.bytes)return 'installed'
  throw Error('Unexpected library status. Check Companion and try again.')
}

export async function requestContentFile(key,signal){
  const entry=contentFiles.get(key)
  if(!entry)throw Error('Unknown library file.')
  if(directLibrary&&entry.item.distributable)return new Response(await directFile(key,signal))
  const read=(item,index)=>localFetch('packages',libraryRoute,{signal,cache:'no-store',
    headers:{'X-Humanoit':item.revision+':'+index}},{interactive:false})
  const result=await read(entry.item,entry.index)
  // A v1.1 Companion can have a complete local study but no v2 manifest.
  if(result.status===404&&entry.item.kind==='feet'){
    const old=localFeet.find(item=>item.keys.includes(key))
    if(old)return read(old,old.keys.indexOf(key))
  }
  return result
}

// A returning tab may still have a service worker from before this skin
// existed. The tab owns the Companion grant and can verify the maps directly.
// Workers and the local development server use the existing asset routes.
export async function contentImage(key){
  if(!contentFiles.has(key))throw Error('Unknown library file.')
  if(directLibrary)return new Blob([await directFile(key)],{type:'image/png'})
  if(web&&currentCompanion()){
    const response=await requestContentFile(key)
    if(!response.ok)throw Error('Library file is unavailable.')
    const bytes=await response.arrayBuffer()
    if(!matchesHash(files[key],bytes.byteLength,await digest(bytes)))throw Error('Invalid library file.')
    return new Blob([bytes],{type:'image/png'})
  }
  const url=(import.meta.env?.BASE_URL||'./')+key.slice('Addons/'.length)
  const response=await fetch(url,{mode:'same-origin',redirect:'error',cache:'no-store'})
  if(!response.ok)throw Error('Library file is unavailable.')
  return response.blob()
}

// One quiet reminder per catalog, per browser. Viewing the offer never counts
// as installation. After an upgrade the new download option is shown once.
const seenKey='humanoit.library.seen'
const edition=()=>[librarySupport(),...libraryItems.map(item=>item.revision)].join(':')
export function markLibrarySeen(){
  if(!web||librarySupport()==='offline')return
  try{localStorage.setItem(seenKey,edition())}catch{}
  window.dispatchEvent(new Event('humanoit-library-seen'))
}

export async function hasNewContent(){
  if(directLibrary||!web||librarySupport()==='offline')return false
  try{if(localStorage.getItem(seenKey)===edition())return false}catch{}
  for(const item of libraryItems){
    const state=await libraryStatus(item)
    if(state==='upgrade'||state==='missing')return true
  }
  return false
}
