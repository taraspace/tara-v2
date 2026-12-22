// Independent frame blocks. Playback needs the same fitted mesh and vertex order,
// but no retargeter, constraints, clip file or running physics.
import {deflateSync,inflateSync} from 'fflate'
import {createPatch,finishPatch} from './refine.js'
import {normals} from '../math/mesh.js'

const header=32,magic=0x31444855,refinedMagic=0x32444855
function signature(model){
  let h=2166136261
  for(const x of model.restPositions)h=Math.imul(h^Math.round(x*100000),16777619)
  return h>>>0
}
export function captureFrame(frame){
  const {joints,rotations,refinement}=frame
  const p=refinement?.positions??frame.positions
  const offset=16+(joints.length+rotations.length)*4
  const bytes=new Uint8Array(offset+p.length*2+(refinement?.mask.length??0)),f=new Float32Array(bytes.buffer,0,offset/4)
  f.set(joints,4);f.set(rotations,4+joints.length)
  f.set(joints.subarray(3,6))
  const q=new Int16Array(bytes.buffer,offset,p.length)
  let peak=1
  for(let i=0;i<p.length;i++)peak=Math.max(peak,Math.abs(p[i]-f[i%3]))
  f[3]=peak/32766
  if(!Number.isFinite(peak))throw Error('Cannot bake a non-finite surface')
  for(let i=0;i<p.length;i++)q[i]=Math.round((p[i]-f[i%3])/f[3])
  if(refinement){
    const start=offset+2*p.length
    for(let i=0;i<refinement.base;i++)if(refinement.mask[i])
      bytes[start+i]=1+Math.round(254*refinement.weights[i])
  }
  const block=deflateSync(bytes,{level:1})
  block.rawSize=bytes.length
  block.refined=!!refinement
  return block
}
export function packFrames(model,blocks,fps){
  // Version 2 carries one raw size per compressed block. Rebuild only
  // connectivity from the mask. Positions are stored after the solve.
  const detail=blocks.some(b=>b.refined)
  const index=new Uint32Array(header/4+blocks.length*(detail?2:1)+1)
  index.set([detail?refinedMagic:magic,signature(model),model.positions.length,model.joints.length,blocks.length,fps])
  if(detail)blocks.forEach((b,i)=>index[9+blocks.length+i]=b.rawSize)
  let off=index.byteLength
  for(const [i,block] of blocks.entries()){index[8+i]=off;off+=block.length}
  index[8+blocks.length]=off
  const bytes=new Uint8Array(off)
  bytes.set(new Uint8Array(index.buffer))
  blocks.forEach((x,i)=>bytes.set(x,index[8+i]))
  return bytes
}
export function openBake(bytes,model,body){
  if(bytes.byteLength<header)throw Error('Incomplete motion cache')
  const [id,hash,n,j,frames,fps]=new Uint32Array(bytes.buffer,bytes.byteOffset,8)
  const detail=id===refinedMagic
  if((!detail&&id!==magic)||hash!==signature(model)||n!==model.positions.length||j!==model.joints.length)
    throw Error('Choose the same fitted body that was used for this bake.')
  if(!frames||frames>100000||!fps||fps>240||bytes.length<header+4*(frames*(detail?2:1)+1))throw Error('Invalid bake timing')
  const table=new Uint32Array(bytes.buffer,bytes.byteOffset+header,frames+1)
  const sizes=detail?new Uint32Array(bytes.buffer,bytes.byteOffset+header+4*(frames+1),frames):null
  const patch=createPatch(body),mask=new Uint8Array(n/3)
  const result={...model,positions:new Float32Array(n),normals:new Float32Array(n),joints:new Float32Array(j),
    rotations:new Float32Array(j/3*4),skinMatrices:null,localTRS:null}
  const offset=4*(4+j+result.rotations.length),length=offset+2*n
  function sample(time){
    const k=Math.min(frames-1,Math.max(0,Math.round(time*fps)))
    if(table[k+1]>bytes.length||table[k]>=table[k+1])throw Error('Invalid frame index')
    const size=sizes?sizes[k]:length
    if(size<length||size>length+n/3+6*body.triangles.length*3)throw Error('Invalid patch size')
    const raw=inflateSync(bytes.subarray(table[k],table[k+1]),{out:new Uint8Array(size)})
    if(raw.length!==size)throw Error('Invalid frame data')
    const f=new Float32Array(raw.buffer,raw.byteOffset,offset/4)
    result.joints.set(f.subarray(4,j+4));result.rotations.set(f.subarray(4+j))
    let region
    if(size!==length){
      if(size<length+mask.length)throw Error('Incomplete patch')
      const start=size-mask.length
      for(let i=0;i<mask.length;i++)mask[i]=raw[start+i]?1:0
      region=patch(mask)
      for(let i=0;i<mask.length;i++)region.weights[i]=mask[i]?(raw[start+i]-1)/254:0
    }
    const p=region?.positions??result.positions
    if(size!==offset+2*p.length+(region?n/3:0))throw Error('Invalid detail frame')
    const q=new Int16Array(raw.buffer,raw.byteOffset+offset,p.length)
    for(let i=0;i<p.length;i++)p[i]=q[i]*f[3]+f[i%3]
    if(region)finishPatch(region,result)
    else {delete result.refinement;normals(result.positions,body.triangles,result.normals)}
    return result
  }
  return {fps,frames,length:(frames-1)/fps,sample}
}
