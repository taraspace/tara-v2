import {readRuntime} from '../epic/package-reader.js'
// Local, topology-only template. Load on demand so the body editor can
// start without touching the DNA assembly tables.
import {gunzipSync} from 'fflate'
import {Reader,requireDNA} from './format.js'
let ready

export function unpackAssembly(input){
  const raw=gunzipSync(input)
  const view=new DataView(raw.buffer,raw.byteOffset,raw.byteLength)
  const size=view.getUint32(4,true),offset=8+((size+3)&~3)
  requireDNA(view.getUint32(0)===0x46424131&&offset<raw.byteLength,'Invalid assembly archive.')
  const table=JSON.parse(new TextDecoder().decode(raw.subarray(8,8+size)))
  requireDNA(table.version===1&&table.counts.join()==='54412,13575,4597,1239','Incorrect assembly revision.')
  const types={u2:Uint16Array,f4:Float32Array,u1:Uint8Array}
  for(const [name,[type,start,length]]of Object.entries(table.arrays)){
    table[name]=new types[type](raw.buffer,raw.byteOffset+offset+start,length)
  }
  // Map each original polygon to welded positions. Deriving the face list
  // from the actual layouts preserves both quad and triangle topology.
  table.faces=table.counts.map((n,lod)=>{
    const r=new Reader(table['combined'+lod+'Topology']),count=r.u32(),indices=new Uint32Array(count)
    for(let i=0;i<count;i++)indices[i]=r.u32()
    r.expect(count);r.take(4*count)
    r.expect(count)
    for(const id of indices)requireDNA(r.u32()===id&&id<n,'Incorrect normal mapping.')
    const faces=new Int32Array(r.u32()*4)
    for(let k=0;k<faces.length;k+=4){
      const size=r.u32()
      requireDNA(size===3||size===4,'Unrecognized body polygon.')
      for(let j=0;j<4;j++)faces[k+j]=j<size?indices[r.u32()]:-1
    }
    r.done()
    return faces
  })
  return table
}
export async function assembly(){
  if(!ready)ready=readRuntime('dna/assembly-v1.bin').then(unpackAssembly).catch(error=>{ready=null;throw error})
  return ready
}
