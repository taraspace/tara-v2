import {readRuntime} from '../epic/package-reader.js'
// Only load a lossless source record if an export can use it. The lighter
// library snapshots quantize face detail and omit a few archive-only fields.
import {gunzipSync} from 'fflate'
import hashes from './sources.json' with {type:'json'}
const known=new Map(Object.entries(hashes).map(([name,id])=>[id,name]))
export const originalName=(id,kind)=>{
  const name=known.get(id)
  return name?.endsWith('.'+kind)?name.slice(0,-kind.length-1):null
}
export async function fingerprint(data){
  const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',data))
  return Array.from(hash,v=>v.toString(16).padStart(2,'0')).join('')
}
export async function originalBytes(preset,type){
  if(!preset?.startsWith('ue:'))return null
  const file=preset.slice(3)+'.'+type
  if(!Object.hasOwn(hashes,file))return null
  const key='presets/states/'+file+'.gz'
  const raw=await readRuntime(key)
  // Vite serves .gz with Content-Encoding. Some static hosts and the
  // local verification tools serve the compressed bytes verbatim.
  const bytes=raw[0]===31&&raw[1]===139?gunzipSync(raw):raw
  if(await fingerprint(bytes)!==hashes[file])throw Error('Incorrect Creator state revision · '+file)
  return bytes
}
