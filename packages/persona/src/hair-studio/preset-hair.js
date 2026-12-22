import {directLibrary} from '../platform/library-cache.js'
import {hairPackages,installed} from '../content/character-library.js'
import {readPackageHair,setHairStyle} from './library.js'

// Only fresh presets opt in. Keep the procedural groom when Companion is
// unavailable. Once installed, surface verification and import failures.
export async function applyPresetHair(state,id){
  const item=hairPackages.find(item=>item.id===id)
  if(!item)return false
  if(directLibrary&&item.distributable){
    setHairStyle(state,await readPackageHair(item))
    return true
  }
  const signal=AbortSignal.timeout(5000)
  if(!await installed(item,signal).catch(()=>false))return false
  const style=await readPackageHair(item,signal).catch(error=>{
    if(error!==signal.reason&&error.name!=='AbortError')throw error
  })
  if(!style)return false
  setHairStyle(state,style)
  return true
}
