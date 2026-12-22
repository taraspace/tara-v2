import {alignFlow} from './line-field.js'
import {N,stride,guides,sampleFibers,region,smoothLongLocks} from './curves.js'
import {smooth} from '../portrait/surface.js'
import {groupTracks} from './locks/cluster.js'

export function followMesh(groom,fit){
  const {fibers,renderLockId}=sampleFibers(groom)
  if(fit.longLocks)smoothLongLocks(fibers)
  alignFlow(fibers,N)
  return groupFibers(fibers,renderLockId)
}

// Choose one actual strand near each cluster centre as the editing guide.
// Keep every render path and its source label, including rare or short locks.
export function groupFibers(fibers,renderLockId){
  const ids=Uint16Array.from({length:fibers.length/stride},(_,i)=>i)
  const zones=Uint8Array.from(ids,i=>region(fibers[i*stride+15],fibers[i*stride+17]))
  const holds=new Float32Array(ids.length)
  const {nodes}=groupTracks({out:fibers,ids,zones,holds,keys:ids,sourceLocks:renderLockId},guides)
  const src=new Float32Array(nodes.length*stride),links=new Uint16Array(ids.length)
  for(let i=0;i<nodes.length;i++){
    const {rep,members}=nodes[i]
    src.set(fibers.subarray(rep*stride,(rep+1)*stride),i*stride)
    for(const id of members)links[id]=i
  }
  const result={src,links,fibers}
  if(renderLockId){
    result.renderLockId=renderLockId
    result.guideLockId=Int32Array.from(nodes,node=>renderLockId[node.rep])
  }
  return result
}

// Estimate the portion supported by the head, weighting by length so a
// cloud of short flyaways cannot dominate a long, hanging style. This sets
// the initial slider only. The artist can still pin or release any region.
export function rootHold(paths){
  let total=0,supported=0
  for(let i=0;i<paths.length;i+=stride)for(let k=i+3;k<i+stride;k+=3){
    const x=paths[k],y=paths[k+1],z=paths[k+2]
    const length=Math.hypot(x-paths[k-3],y-paths[k-2],z-paths[k-1])
    const radius=Math.hypot(x/.09,(z-.01)/.109)
    const support=smooth(-.075,.015,y-1.61)*(1-smooth(1.1,1.58,radius))
    total+=length
    supported+=support*length
  }
  return Math.round(100*Math.max(.4,Math.min(.75,supported/(total||1))))
}
