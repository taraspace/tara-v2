import {validExposure,validBindings} from './view-bins.js'
import {bakeStorage,loadLocks,saveLocks} from './cache.js'

async function prepare({input,key,rebuild}){
  const progress=value=>self.postMessage({progress:value})
  let bake,storageError
  if(!rebuild){
    try{
      const row=await loadLocks(key)
      if(row?.fiberLocks?.length===input.ids.length&&row.rig?.frames&&row.clusters?.groups&&
        row.cards?.atlas?.coverage&&row.optics?.visibility&&row.optics?.sheen&&
        validBindings(row.bindings,input.ids.length)&&validExposure(row.exposure,input.ids.length))bake=row
    }
    catch(e){storageError=e.message||e.name}
  }
  const cached=!!bake
  if(!cached){
    progress(.06)
    const {buildLocks}=await import('./build.js')
    bake=buildLocks(input,progress)
  }
  const {buffers,bytes}=bakeStorage(bake)
  if(!cached){
    try{await saveLocks(key,bake,bytes);storageError=undefined}
    catch(e){storageError=e.message||e.name}
  }
  self.postMessage({bake:{...bake,key,cached,bytes,storageError}},buffers)
}

self.onmessage=({data})=>prepare(data).catch(e=>{
  self.postMessage({error:e.message||'Hair lock generation failed'})
})
