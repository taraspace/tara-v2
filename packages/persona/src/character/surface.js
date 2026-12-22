import {readArray} from './arrays.js'

export function triangulate(quads,diagonal){
  const indices=new Uint32Array(6*quads.length/4)
  for(let i=0,j=0;i<quads.length;i+=4,j+=6){
    const flip=diagonal?.[i>>2]||0
    indices[j]=quads[i];indices[j+1]=quads[i+1];indices[j+2]=quads[i+2+flip]
    indices[j+3]=quads[i+flip];indices[j+4]=quads[i+2];indices[j+5]=quads[i+3]
  }
  return indices
}

// Existing material maps use two tiles. Keep those coordinates separate
// from the square native layout and never resample the source images.
export function applyLayout(data,bytes){
  const {indices,baseIndex,uv}=data
  const offset=indices.length*4,rows=(bytes.byteLength-offset)/12
  if(!Number.isSafeInteger(rows)||rows<baseIndex.length||rows>indices.length)throw Error('Invalid layout size')
  const mapped=readArray(bytes,['u4',0,indices.length])
  const source=readArray(bytes,['u4',offset,rows])
  const native=readArray(bytes,['f4',offset+rows*4,rows*2])
  const weld=new Uint32Array(rows),tileUV=new Float32Array(2*rows)
  for(let i=0;i<rows;i++){
    const id=source[i]
    if(id>=baseIndex.length||i<baseIndex.length&&id!==i)throw Error('Invalid layout source')
    weld[i]=baseIndex[id]
    if(!data.nativeOnly){
      tileUV[2*i]=uv[2*id]*.5
      tileUV[2*i+1]=uv[2*id+1]
    }
  }
  for(let k=0;k<indices.length;k++){
    if(source[mapped[k]]!==indices[k])throw Error('Layout changed triangle correspondence')
  }
  if(data.nativeOnly)tileUV.set(native)
  else data.originalLayout={indices,baseIndex,uv,source}
  data.indices=mapped.slice()
  data.baseIndex=weld
  data.uv=native
  data.tileUV=tileUV
  if(data.nativeOnly&&data.liningFaces)splitLining(data,data.liningFaces)
}

// A lip seam may have the same position and UV on two differently shaded
// faces. Split only those rows, leaving the welded topology untouched.
export function splitLining(data,faces){
  const {indices,baseIndex,uv}=data
  const inner=new Uint8Array(indices.length/3)
  for(const face of faces){
    if(face>=inner.length)throw Error('Invalid oral material face')
    inner[face]=1
  }
  const outside=new Uint8Array(baseIndex.length),duplicates=new Map()
  for(let i=0;i<indices.length;i++)if(!inner[Math.floor(i/3)])outside[indices[i]]=1
  for(const f of faces)for(let i=f*3;i<f*3+3;i++){
    const id=indices[i]
    if(outside[id]&&!duplicates.has(id))duplicates.set(id,baseIndex.length+duplicates.size)
  }
  const n=baseIndex.length+duplicates.size
  const rows=new Uint32Array(n),coords=new Float32Array(2*n),lining=new Uint8Array(n)
  rows.set(baseIndex);coords.set(uv)
  for(const [i,j] of duplicates){
    rows[j]=baseIndex[i]
    coords[2*j]=uv[2*i];coords[2*j+1]=uv[2*i+1]
  }
  for(const f of faces)for(let i=f*3;i<f*3+3;i++){
    indices[i]=duplicates.get(indices[i])??indices[i]
    lining[indices[i]]=1
  }
  data.baseIndex=rows
  data.tileUV=data.uv=coords
  data.lining=lining
}
