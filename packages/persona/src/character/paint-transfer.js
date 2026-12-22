// Match corners inside each quad. Either diagonal may have been selected
// when triangulating the template, so triangle offsets alone are ambiguous.
export function paintChart({faces,vertex,tex,uv},triangles,start,end,tile){
  if(faces.length*3!==triangles.length*2||start%6||end%6||start<0||end>triangles.length||start>=end)
    throw Error('Incompatible texture topology.')
  const indices=new Uint32Array(end-start)
  const coords=new Float32Array(uv.length)
  for(let i=start;i<end;i++){
    const q=4*Math.floor(i/6)
    let k=q
    while(k<q+4&&vertex[faces[k]]!==triangles[i])k++
    if(k===q+4)throw Error('Incompatible texture corner '+i)
    const id=tex[faces[k]]
    indices[i-start]=id
    coords[2*id]=uv[2*id]-tile
    coords[2*id+1]=uv[2*id+1]
  }
  return {indices,uv:coords}
}
