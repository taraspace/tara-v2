import {origin,cell,size} from './contact.js'

// Fitted body buffers are mutable. Compare to the last accepted rest shape,
// never to the preceding render. Tiny pressure adjustments and floating-point
// noise must not move a vertex across an arbitrary hash bin and retire a bake.
// Keep the same portrait volume as contactField, with two extra cells along
// each boundary so that seams and triangles near the edge remain covered.
const tolerance=cell/8
const y0=origin[1]-2*cell,y1=origin[1]+(size[1]+1)*cell
function relevant(p,i,e){
  const y=p[i]*e[1]+p[i+1]*e[5]+p[i+2]*e[9]+e[13]
  return y>=y0&&y<=y1
}
function matches(a,b,e){
  const p=a.positions,q=b.positions
  if(p.length!==q.length||a.index.length!==b.index.length)return false
  // Three.js uses a fresh index object when regenerating some layers.
  if(a.index!==b.index){
    for(let i=0;i<a.index.length;i++)if(a.index[i]!==b.index[i])return false
  }
  for(let i=0;i<p.length;i+=3){
    if(a.anchor&&a.anchor[i+1]>1.49)continue
    if(Math.abs(p[i]-q[i])<=tolerance&&Math.abs(p[i+1]-q[i+1])<=tolerance&&Math.abs(p[i+2]-q[i+2])<=tolerance)continue
    if(relevant(p,i,e)||relevant(q,i,e))return false
  }
  return true
}
export function surfaceFit(prior,layers,matrix){
  if(prior&&prior.layers.length===layers.length&&
    matrix.elements.every((v,i)=>Math.abs(v-prior.matrix[i])<.00001)&&
    layers.every((a,i)=>matches(a,prior.layers[i],prior.inverse)))return prior
  return {matrix:matrix.elements.slice(),inverse:matrix.clone().invert().elements,
    layers:layers.map(({positions,index})=>({positions:positions.slice(),index}))}
}
