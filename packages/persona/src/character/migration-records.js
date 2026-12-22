import {zipSync,strToU8} from 'fflate'
import {nativePrefix,visitGroups} from '../dna/rig.js'
import {ranges} from '../conform/custom/posed-rbf.js'
import {fingerprint} from '../state/source.js'

// Fixed ZIP timestamps make the private validation records independently
// verifiable on another machine, before decoding any project-provided data.
export function makeRecord(data){
  const chunks={}
  let id=0
  chunks.index=strToU8(JSON.stringify(data,(_,value)=>{
    if(!ArrayBuffer.isView(value))return value
    const span=String(++id)
    chunks[span]=new Uint8Array(value.buffer,value.byteOffset,value.byteLength)
    return {span,type:value.constructor.name}
  }))
  return zipSync(chunks,{level:1,mtime:new Date(2000,0,1)})
}
const span=async bytes=>({length:bytes.length,hash:await fingerprint(bytes)})
const rules=async (m,keys)=>Object.fromEntries(await Promise.all(keys.map(async k=>[k,await span(m[k])])))
const names=['mlbh','rbfb','rbfe','jbmd','twsw']

// Only fingerprints of invariant layers. Mesh and behavior bytes must be
// present in the user's actual character file.
export async function bodySchema(a){
  const behavior=a.bhvr.slice()
  visitGroups(a.bhvr,(_r,_c,k)=>behavior.fill(0,k,k+4))
  const prefixes={}
  for(const k of ['combined','body']){
    const def=a[k+'Def']
    prefixes[k]=await Promise.all([span(def),span(nativePrefix(def))])
  }
  return {targets:ranges(a.rbfb),parts:a.parts,counts:a.counts,limits:a.limits,bodyIndex0:a.bodyIndex0,
    bodyCounts:[0,1,2,3].map(i=>a['bodyIndex'+i].length),behavior:await span(behavior),prefixes,
    ...await rules(a,[...names,...Object.keys(a.arrays).filter(k=>/^(body|combined)\d(UV|Topology)$/.test(k))])}
}
export async function faceSchema(t){
  return {parts:t.parts,parents:t.parents,rotation:t.rotation,
    meshes:t.meshes.map(({name,lod,count,bytes})=>({name,lod,count,bytes})),
    ...await rules(t,[...names,'bhvr','definition','originalPrefix','shortJbmd',...Object.keys(t.arrays).filter(k=>/^(uv|topology)\d+$/.test(k))])}
}
