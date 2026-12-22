import {setPackageInventory} from './pack-reader.js'
import {inventory,packageBase} from '../../services/package-catalog.mjs'
import {web} from './host.js'
import {currentCompanion,localFetch} from './companion.js'

let mounted
export function mountPackages(present,native){
  setPackageInventory(present)
  mounted={groups:inventory(present),native}
}
// Only skip a read when this workspace knows that exact file is absent.
// The local server and standalone workers may have no mounted inventory.
export const missingPackageFile=(group,key)=>mounted?.groups[group]?.missing.includes(key)??false
export const nativePack=()=>!!mounted?.native
export async function packageStatus(signal){
  if(web&&!currentCompanion()?.connected)return mounted
  if(web&&!currentCompanion().enabled('packages'))await currentCompanion().checkNative(signal??new AbortController().signal,['packages'])
  const response=await localFetch('packages',packageBase,{signal,cache:'no-store'},{interactive:false})
  if(!response.ok||!response.headers.get('content-type')?.includes('application/json'))
    throw Error('Update the local service and check again.')
  const {present,installed}=await response.json()
  return {groups:mounted&&!mounted.native?mounted.groups:inventory(present),installed}
}
