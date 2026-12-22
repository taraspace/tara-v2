import {topology} from '../math/mesh.js'

// The two render vertices at a UV seam share one physical stitch. Walk
// the intact mesh so a repair can still find the inside of an opening.
const adjacency=new WeakMap()
export function releaseStitches(shell){adjacency.delete(shell)}
export function stitches(shell){
  let graph=adjacency.get(shell)
  if(!graph){
    const faces=new Uint32Array(shell.restFaces.length)
    for(let i=0;i<faces.length;i++)faces[i]=shell.baseVertex[shell.restFaces[i]]
    graph=topology(shell.count,faces)
    adjacency.set(shell,graph)
  }
  return graph
}

// Shortest edge paths from a point inside the seed triangle, in metres.
// Keep only the local frontier and revisit a stitch if a shorter path
// appears. A grip may exclude open stitches. Baked marks use the rest mesh.
export function connectedPatch(shell,seeds,center,radius,positions=shell.ref,eligible=null){
  const {neighbors,offsets}=stitches(shell)
  const distance=new Float32Array(shell.count).fill(Infinity)
  const queued=new Uint8Array(shell.count),queue=[],ids=[]
  function visit(i,d){
    d=Math.fround(d)
    if(d>radius||!(d<distance[i])||eligible&&!eligible(i))return
    if(distance[i]===Infinity)ids.push(i)
    distance[i]=d
    if(!queued[i]){queue.push(i);queued[i]=1}
  }
  for(const i of seeds){
    const k=3*i
    visit(i,Math.hypot(positions[k]-center.x,positions[k+1]-center.y,positions[k+2]-center.z))
  }
  for(let q=0;q<queue.length;q++){
    const i=queue[q],a=3*i
    queued[i]=0
    for(let e=offsets[i];e<offsets[i+1];e++){
      const j=neighbors[e],b=3*j
      if(distance[j]<=distance[i])continue
      const x=positions[b]-positions[a],y=positions[b+1]-positions[a+1],z=positions[b+2]-positions[a+2]
      visit(j,distance[i]+Math.sqrt(x*x+y*y+z*z))
    }
  }
  return {ids,distance}
}
