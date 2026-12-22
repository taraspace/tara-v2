// The 18 older compatibility rigs share the same neutral vertex
// order and bone hierarchy but can have other LOD membership and RBF rules.
// Identify *all* non-descriptor layers before relaxing the normal checks.
import {fixedHashes} from './fixed-hashes.js'
import {Writer} from './format.js'

export async function fixedIdentity(layers,table){
  if(!globalThis.crypto?.subtle)return null
  const w=new Writer(layers.get('geom').payload.length+160000)
  for(const key of ['defn','bhvr','geom','mlbh','rbfb','rbfe','jbmd','twsw']){
    const part=layers.get(key)
    if(!part||part.revision!==table.parts[key])return null
    w.u32(part.payload.length)
    w.raw(part.payload)
  }
  const digest=await globalThis.crypto.subtle.digest('SHA-256',w.result())
  const key=Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,'0')).join('')
  return fixedHashes[key]??null
}

// Fixed templates sometimes include complex legacy rows with many zero
// entries. The viewport keeps every original entry. When editing a shape,
// adapt to the current 12/8/8/4 influence limits for newly written files.
export function modernSkin(source,count){
  const offsets=new Uint32Array(count+1),weights=new Float32Array(12*count),jointIds=new Uint16Array(12*count)
  let end=0
  for(let i=0;i<count;i++){
    const begin=end
    for(let j=source.offsets[i];j<source.offsets[i+1];j++){
      const value=source.weights[j]
      if(value<=0||end-begin===12&&weights[end-1]>=value)continue
      if(end-begin<12)end++
      let cursor=end-1
      while(cursor>begin&&weights[cursor-1]<value){
        weights[cursor]=weights[cursor-1];jointIds[cursor]=jointIds[cursor-1];cursor--
      }
      weights[cursor]=value;jointIds[cursor]=source.jointIds[j]
    }
    let sum=0
    for(let k=begin;k<end;k++)sum+=weights[k]
    for(let k=begin;k<end;k++)weights[k]/=sum
    offsets[i+1]=end
  }
  return {weights:weights.subarray(0,end),jointIds:jointIds.subarray(0,end),offsets}
}
