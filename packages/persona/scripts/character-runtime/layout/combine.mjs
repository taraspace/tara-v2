// Join two independently indexed UV sets by triangle corner. Keep the
// original prefix for wire edges and add rows only where a new chart cuts
// an existing one. Skin weights and deformation always use welded IDs.
export function combine(rowCount,indices,layout){
  if(indices.length!==layout.indices.length)throw Error('Layout triangle count changed')
  const source=Array.from({length:rowCount},(_,i)=>i)
  const native=new Int32Array(rowCount).fill(-1),extra=new Map(),uv=[]
  const mapped=indices.map((id,k)=>{
    const vertex=layout.indices[k]
    if(id>=rowCount||vertex>=layout.uv.length/2)throw Error('Invalid chart vertex')
    let row=id
    if(native[id]===-1)native[id]=vertex
    else if(native[id]!==vertex){
      const key=vertex*rowCount+id
      if(!extra.has(key)){
        extra.set(key,source.length)
        source.push(id)
      }
      row=extra.get(key)
    }
    uv[row*2]=layout.uv[vertex*2]
    uv[row*2+1]=layout.uv[vertex*2+1]
    return row
  })
  if(native.includes(-1))throw Error('Unused source row')
  return {indices:mapped,source:Uint32Array.from(source),uv:Float32Array.from(uv)}
}
