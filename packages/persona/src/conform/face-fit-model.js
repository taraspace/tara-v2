import {direct,readComponent} from '../character/direct.js'
import {readRuntime} from '../epic/package-reader.js'
import {HEAD,JOINTS,LIDS} from '../head/archive.js'

const digest='b32ac801edd1bcdf9d166d6767b06f7ceab5ee095e2668a2200fef87e9e9979f'

// The character-rig converter stores the neutral points, observation
// weights and full precision regional bases in one numerical archive.
async function load(){
  if(direct)return readComponent('fitting')
  const packed=await readRuntime('head/conform-v1.bin')
  const raw=globalThis.DecompressionStream?
    await new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer():
    (await import('fflate')).gunzipSync(packed).buffer
  const hash=await crypto.subtle.digest('SHA-256',raw)
  if(Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('')!==digest)
    throw Error('Incorrect face fitting model revision.')
  const header=new DataView(raw)
  const count=header.getUint32(4,true),regions=header.getUint32(8,true)
  if(header.getUint32(0)!==0x55464831||count!==JOINTS+LIDS||regions!==22)
    throw Error('Invalid face fitting model.')
  let cursor=12
  function read(Type,n){
    const values=new Type(raw,cursor,n)
    cursor+=values.byteLength
    return values
  }
  const mean=read(Float32Array,3*count),mask=read(Float32Array,HEAD)
  const patches=[],decoder=new TextDecoder()
  for(let index=0;index<regions;index++){
    const [n,modes,bytes]=read(Uint32Array,3)
    if(!n||n>count||!modes||modes>128||!bytes||bytes>128)throw Error('Invalid face region dimensions.')
    const id=decoder.decode(read(Uint8Array,bytes))
    cursor=(cursor+3)&~3
    const ids=read(Uint32Array,n),weights=read(Float32Array,n)
    const pca=read(Float32Array,n*3*modes)
    const origin=[0,0,0]
    for(let i=0;i<n;i++){
      const vertex=ids[i]
      if(vertex>=count||i&&vertex<=ids[i-1])throw Error('Invalid face region correspondence.')
      for(let c=0;c<3;c++)origin[c]+=mean[3*vertex+c]/n
    }
    patches.push({id,index,ids,weights,pca,modes,origin})
  }
  if(cursor!==raw.byteLength)throw Error('Incorrect face fitting model revision.')
  return {mean,mask,patches}
}

let model
export function readFaceFitModel(){
  return model??=load().catch(error=>{model=undefined;throw error})
}

export async function faceFitMask(){
  const {mask}=await readFaceFitModel()
  return Uint8Array.from(mask,w=>w>0)
}
