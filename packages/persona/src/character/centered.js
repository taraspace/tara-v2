// A fitted origin is in metres. The tape solver works in centimetres before
// floor placement and sculpting. Undo that fixed fit once per prediction,
// then apply only the displacement from the selected control origin.
export function centerPredictor(layer,origin,fit,controls,vertices){
  const ref=new Float64Array(layer.rows)
  for(let i=0;i<ref.length;i++){
    const j=vertices?3*vertices[Math.floor(i/3)]+i%3:i
    ref[i]=100*origin[j]+fit[j]
  }
  layer.reference=ref
  layer.center=controls
}

export function restoreRouting(body,spec){
  const {vertexCount:n,rawNames,jointNames,originRaw,originMesh,originJoints,unfitMesh,unfitJoints}=body
  if(body.basisOffsets||body.basisIds||body.base||body.jointBase||body.starterMesh||
    spec.some(x=>x.position))throw Error('Conflicting body origins')
  for(const [a,size,Type] of [[originRaw,rawNames.length,Float32Array],[originMesh,3*n,Float32Array],
    [originJoints,3*jointNames.length,Float32Array],[unfitMesh,3*n,Float64Array],[unfitJoints,3*jointNames.length,Float64Array]]){
    if(!(a instanceof Type)||a.length!==size||!a.every(Number.isFinite))throw Error('Invalid body origin')
  }
  const starts=new Uint32Array(n+1),blocks=spec.slice(0,-2)
  const seen=new Uint8Array(n)
  let last=-1
  for(const {vertices,channels,cols,rows} of blocks){
    if(!Array.isArray(vertices)||!vertices.length||vertices.length*3!==rows||vertices[0]<=last||
      !Array.isArray(channels)||!channels.length||channels.length!==cols||
      channels.some((id,i)=>!Number.isInteger(id)||id<0||id>=rawNames.length||i&&id<=channels[i-1]))
      throw Error('Invalid predictor inputs')
    last=vertices[0]
    for(const [i,v] of vertices.entries()){
      if(!Number.isInteger(v)||v<0||v>=n||seen[v]||i&&v<=vertices[i-1])throw Error('Invalid predictor output')
      seen[v]=1
      starts[v+1]=cols
    }
  }
  if(seen.includes(0))throw Error('Missing predictor output')
  for(let i=1;i<=n;i++)starts[i]+=starts[i-1]
  const ids=new Uint16Array(starts[n])
  for(const {vertices,channels} of blocks)for(const v of vertices)ids.set(channels,starts[v])
  body.basisOffsets=starts
  body.basisIds=ids
}
