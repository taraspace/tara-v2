import {epicExportNotice} from '../epic/export-terms.js'
import {assembly} from '../dna/archive.js'
import {faceLayout} from '../dna/face.js'
import {Reader} from '../dna/format.js'
import {zipSync,strToU8} from 'fflate'

export const slots={combined:'Full character',body:'Body',head:'Head',teeth:'Teeth',eyeLeft:'Left eye',eyeRight:'Right eye'}
const cache=new Map()
function indexList(r,count){
  const len=r.u32()
  if(count!==undefined&&len!==count)throw Error('Template layout size mismatch')
  return Uint32Array.from({length:len},()=>r.u32())
}
async function topology(slot){
  if(import.meta.env?.HUMANOIT_PROFILE_ONLY){
    const {converted}=await import('../character/compatibility.js')
    return converted('layout-'+slot)
  }
  let meta,ids
  if(slot==='combined'||slot==='body'){
    const a=await assembly(),k=slot+'0'
    ids=slot==='body'?a.bodyIndex0:null
    meta={name:slot+'_lod0_mesh',count:ids?.length||a.counts[0],layout:a[k+'Topology'],uv:a[k+'UV']}
  }else meta=await faceLayout(slot)
  return decodeLayout(slot,meta,ids)
}
export function decodeLayout(slot,meta,ids){
  const uvReader=new Reader(meta.uv),n=uvReader.u32()
  const uv=new Float32Array(n*2)
  for(let i=0;i<n;i++)uv[i*2]=uvReader.float()
  uvReader.expect(n)
  for(let i=0;i<n;i++)uv[2*i+1]=uvReader.float()
  uvReader.done()
  const reader=new Reader(meta.layout)
  const vertex=indexList(reader),tex=indexList(reader,vertex.length)
  indexList(reader,vertex.length)
  const faces=new Int32Array(4*reader.u32()).fill(-1)
  let triangleCount=0
  for(let i=0;i<faces.length;i+=4){
    const size=reader.u32()
    triangleCount+=size-2
    if(size!==3&&size!==4)throw Error('Unexpected template polygon')
    for(let j=i;j<i+size;j++)faces[j]=reader.u32()
  }
  return {slot,count:meta.count,name:meta.name,ids,uv,vertex,tex,faces,triangleCount}
}
export function layout(slot){
  if(!Object.hasOwn(slots,slot))throw Error('Choose a template slot')
  if(!cache.has(slot))cache.set(slot,topology(slot).catch(e=>{cache.delete(slot);throw e}))
  return cache.get(slot)
}

export function templateOBJ(t,p){
  if(p.length!==3*t.count)throw Error('Template geometry changed vertex count')
  const lines=['# Humanoit · Creator template, neutral space, Y up, centimetres','# Preserve point order or UV correspondence.','o '+t.name]
  for(let i=0;i<p.length;i+=3)lines.push('v '+p[i]+' '+p[i+1]+' '+p[i+2])
  for(let i=0;i<t.uv.length;i+=2)lines.push('vt '+t.uv[i]+' '+t.uv[i+1])
  for(let i=0;i<t.faces.length;i+=4){
    let s='f'
    for(let j=i;j<i+4;j++){
      const id=t.faces[j]
      if(id>=0)s+=' '+(t.vertex[id]+1)+'/'+(t.tex[id]+1)
    }
    lines.push(s)
  }
  return lines.join('\n')+'\n'
}
export async function templatePositions(slot,rest,neutral){
  if(slot==='combined')return Float32Array.from(rest,x=>x*100)
  if(slot==='body'){
    const {ids}=await layout('body')
    return Float32Array.from({length:ids.length*3},(_,i)=>rest[ids[(i/3)|0]*3+i%3]*100)
  }
  return neutral[slot].slice()
}
export async function templatePackage(rest,neutral){
  const files={}
  for(const slot of Object.keys(slots)){
    const t=await layout(slot)
    const p=await templatePositions(slot,rest,neutral)
    files[slot+'.obj']=strToU8(templateOBJ(t,p))
  }
  files['README.txt']=strToU8([
    'Humanoit · Creator template parts','',
    'These untextured neutral meshes use centimetres and the Y axis points up.',
    'combined.obj has the welded body and head in body space.',
    'body.obj uses the separate body order. The four face parts use the facial rig’s neutral coordinates.',
    'In a DCC, edit the neutral shape, keeping each part’s vertex order or original UVs.',
    'Keep the four face parts together when applying a transform.',
    'Choose Conform mesh to reopen individual OBJ files. Use the full mesh or separate parts.',
    'For editable poses and materials, keep your .humanoit project.',
    ...epicExportNotice
  ].join('\n'))
  return zipSync(files,{level:3})
}
