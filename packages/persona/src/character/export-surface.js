// Each ordered pair of triangles belongs to one quad. Detect the split
// from the shared edge, retaining the first corner and the winding.
export function exportSurface(triangles,count,headCount){
  if(!(triangles instanceof Uint32Array)||!triangles.length||triangles.length%6||
     !Number.isSafeInteger(count)||count<4||!Number.isInteger(headCount)||headCount<0||headCount>count)
    throw Error('Invalid exported surface')
  const n=triangles.length/6
  const quads=new Uint32Array(n*4),diagonal=new Uint8Array(n)
  let headEnd=0
  for(let i=0,j=0;i<triangles.length;i+=6,j++){
    const a=triangles[i],b=triangles[i+1],d=triangles[i+5]
    const flip=triangles[i+3]===b
    const c=triangles[i+4]
    if(a>=count||b>=count||c>=count||d>=count||new Set([a,b,c,d]).size!==4||
       triangles[i+2]!== (flip?d:c)||triangles[i+3]!== (flip?b:a))throw Error('Invalid quad at '+j)
    quads.set([a,b,c,d],4*j)
    diagonal[j]=Number(flip)
    if(Math.max(a,b,c,d)<headCount&&headEnd===i)headEnd=i+6
  }
  return {quads,diagonal,triangles,baseIndex:Uint32Array.from({length:count},(_,i)=>i),headEnd}
}
