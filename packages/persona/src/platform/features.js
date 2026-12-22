import {directLibrary,readLibraryObject} from './library-cache.js'
import {featureObjects} from '../../services/feature-objects.mjs'

export async function featureBytes(id,signal){
  if(!directLibrary||!Object.hasOwn(featureObjects,id))throw Error('Unknown browser feature.')
  const pin=featureObjects[id]
  const data=await readLibraryObject(pin,pin.title,signal)
  return new Uint8Array(data)
}
