import {Reader,requireDNA,equalBytes} from '../../dna/format.js'

// Use only trusted offsets. The project reader verifies the complete range
// list before using it. rbfb 1.0 is LOD indices, size-prefixed solvers,
// then poses. Only raw XYZW samples may change in a posed neutral.
export function ranges(template){
  const r=new Reader(template),out=[]
  const skip=()=>r.take(r.u32()*2)
  skip()
  const lists=r.u32()
  for(let i=0;i<lists;i++)skip()
  r.expect(72,'RBF solver')
  let floats=0
  for(let i=0;i<72;i++){
    const size=r.u32(),end=r.p+size
    r.take(r.u32())
    r.expect(4,'driver channel')
    const driver=r.u16()
    r.take(6)
    const samples=r.u32()
    r.take(2*samples)
    r.expect(samples*4,'quaternion component')
    out.push({driver,offset:r.p,samples})
    floats+=4*samples
    r.take(16*samples+20)
    requireDNA(samples>0&&r.p===end,'Unexpected RBF solver size.')
  }
  r.expect(215,'pose')
  requireDNA(floats===1144,'Unexpected RBF target count.')
  return out
}
const view=data=>new DataView(data.buffer,data.byteOffset,data.byteLength)
const q=(v,o)=>[v.getFloat32(o),v.getFloat32(o+4),v.getFloat32(o+8),v.getFloat32(o+12)]
function multiply([x,y,z,w],[a,b,c,d]){
  return [w*a+x*d+y*c-z*b,w*b-x*c+y*d+z*a,w*c+x*b-y*a+z*d,w*d-x*a-y*b-z*c]
}
const close=(a,b)=>a.every((v,i)=>Math.abs(v-b[i])<2e-6)

/** Accept a single rigid change of basis per driver. All 72 neutral targets
 * in the bundled archetype are identity, so the first transformed quaternion
 * determines every other sample unambiguously, including repeated drivers. */
export function compatiblePosedRBF(candidate,template){
  if(candidate?.length!==template.length)return false
  const data=view(candidate),base=view(template),drivers=new Map()
  let last=0
  for(const {driver,offset,samples} of ranges(template)){
    if(!equalBytes(candidate.subarray(last,offset),template.subarray(last,offset)))return false
    const change=q(data,offset)
    if(!close(q(base,offset),[0,0,0,1])||!(Math.abs(Math.hypot(...change)-1)<2e-6))return false
    if(drivers.has(driver)&&!close(change,drivers.get(driver)))return false
    drivers.set(driver,change)
    last=offset+16*samples
    for(let i=offset+16;i<last;i+=16)
      if(!close(q(data,i),multiply(change,q(base,i))))return false
  }
  return equalBytes(candidate.subarray(last),template.subarray(last))
}

export function writePosedTargets(bytes,targets){
  const template=bytes.slice(),dst=view(bytes)
  let index=0
  for(const {offset,samples} of ranges(template))
    for(let i=0;i<samples*4;i++)dst.setFloat32(offset+4*i,targets[index++])
  requireDNA(index===targets.length&&compatiblePosedRBF(bytes,template),'Invalid transformed RBF samples.')
}
