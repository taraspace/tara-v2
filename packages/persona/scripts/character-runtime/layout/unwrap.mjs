// Build a new, single-tile UV set from welded neutral positions and faces.
// All chart cuts stay fixed as the body deforms.
import {Vector3} from 'three'
import {pack} from './pack.mjs'
import {auditLayout,overlaps} from './audit.mjs'

function adjacency(points,triangles){
  const n=triangles.length/3,edges=new Map(),neighbors=new Int32Array(triangles.length).fill(-1)
  const area=new Float64Array(n),normals=[]
  for(let i=0;i<n;i++){
    const k=3*i,a=points[triangles[k]],b=points[triangles[k+1]],c=points[triangles[k+2]]
    const normal=new Vector3().subVectors(b,a).cross(new Vector3().subVectors(c,a))
    area[i]=normal.length()
    if(!(area[i]>0))throw Error('Invalid neutral triangle '+i)
    normals.push(normal.normalize())
    for(let j=0;j<3;j++){
      const u=triangles[k+j],v=triangles[k+(j+1)%3],key=u*points.length+v
      if(edges.has(key))throw Error('Repeated directed edge')
      const twin=edges.get(v*points.length+u)
      if(twin!==undefined){
        neighbors[k+j]=Math.floor(twin/3)
        neighbors[twin]=i
      }
      edges.set(key,k+j)
    }
  }
  return {area,normals,neighbors}
}

function axes(normal){
  const right=new Vector3().crossVectors(Math.abs(normal.y)<.9?new Vector3(0,1,0):new Vector3(1,0,0),normal).normalize()
  const up=new Vector3().crossVectors(normal,right)
  return {right,up}
}

// Curved folds can overlap in projection even when every face points
// forward. Leave an overlapping face unclaimed for a later island.
function chartFilter(points,triangles,axes,cell,buffer){
  const grid=new Map()
  return f=>{
    const offset=6*f
    let xmin=Infinity,ymin=Infinity,xmax=-Infinity,ymax=-Infinity
    for(let j=0;j<3;j++){
      const p=points[triangles[3*f+j]],u=p.dot(axes.right),v=p.dot(axes.up)
      buffer[offset+2*j]=u;buffer[offset+2*j+1]=v
      const x=Math.floor(u/cell),y=Math.floor(v/cell)
      xmin=Math.min(xmin,x);xmax=Math.max(xmax,x)
      ymin=Math.min(ymin,y);ymax=Math.max(ymax,y)
    }
    const cells=[]
    for(let x=xmin;x<=xmax;x++)for(let y=ymin;y<=ymax;y++){
      const key=x*1048576+y
      let offsets=grid.get(key)
      if(!offsets)grid.set(key,offsets=[])
      for(const prior of offsets)if(overlaps(buffer,prior,offset))return false
      cells.push(offsets)
    }
    for(const offsets of cells)offsets.push(offset)
    return true
  }
}

// Test rotations in the chart plane and compensate for foreshortening.
function project(points,triangles,faces,{right,up},scale){
  const ids=new Set()
  for(const f of faces)for(let i=0;i<3;i++)ids.add(triangles[f*3+i])
  const coords=Array.from(ids,id=>({id,x:points[id].dot(right)*scale,y:points[id].dot(up)*scale}))
  let best
  for(let i=0;i<32;i++){
    const c=Math.cos(i*Math.PI/64),s=Math.sin(i*Math.PI/64)
    let x0=Infinity,x1=-Infinity,y0=Infinity,y1=-Infinity
    for(const {x,y} of coords){
      const u=c*x-s*y,v=s*x+c*y
      x0=Math.min(x0,u);x1=Math.max(x1,u)
      y0=Math.min(y0,v);y1=Math.max(y1,v)
    }
    const w=x1-x0,h=y1-y0
    if(!best||w*h<best.w*best.h)best={w,h,c,s,x0,y0}
  }
  const {c,s,x0,y0,w,h}=best
  for(const p of coords){
    const {x,y}=p
    p.x=c*x-s*y-x0
    p.y=s*x+c*y-y0
  }
  return {w,h,coords,faces}
}

// Sort and rotate the input triangles for chart growth only. Neither the
// layout nor its seams depend on which corner the original author visited first.
function canonical(input){
  const ids=new Uint32Array(input.length)
  for(let i=0;i<input.length;i+=3){
    const a=input[i],b=input[i+1],c=input[i+2]
    const first=a<b&&a<c?0:b<c?1:2
    for(let j=0;j<3;j++)ids[i+j]=i+(first+j)%3
  }
  const order=Array.from({length:input.length/3},(_,i)=>3*i)
  order.sort((a,b)=>input[ids[a]]-input[ids[b]]||input[ids[a+1]]-input[ids[b+1]]||input[ids[a+2]]-input[ids[b+2]])
  return Uint32Array.from(ids,(_,i)=>ids[order[Math.floor(i/3)]+i%3])
}

export function unwrap(base,input){
  const permutation=canonical(input),triangles=permutation.map(i=>input[i])
  if(!base.length||base.length%3||!triangles.length||triangles.length%3)throw Error('Invalid layout input')
  const points=Array.from({length:base.length/3},(_,i)=>new Vector3().fromArray(base,3*i))
  const {area,normals,neighbors}=adjacency(points,triangles)
  const seeds=Array.from(area.keys()).sort((a,b)=>area[b]-area[a]||a-b)
  const taken=new Uint8Array(area.length),charts=[]
  const buffer=new Float64Array(6*area.length)
  for(const seed of seeds){
    if(taken[seed])continue
    const faces=[seed],axis=normals[seed]
    // Bound the radius in local edge lengths to avoid long, thin islands.
    const center=points[triangles[seed*3]],radius2=area[seed]*100
    const plane=axes(axis),accept=chartFilter(points,triangles,plane,Math.sqrt(area[seed]),buffer)
    accept(seed)
    taken[seed]=1
    let surface=0,projected=0
    for(let i=0;i<faces.length;i++){
      const f=faces[i]
      surface+=area[f]
      projected+=area[f]*axis.dot(normals[f])
      for(let j=0;j<3;j++){
        const adjacent=neighbors[3*f+j]
        if(adjacent<0||taken[adjacent]||axis.dot(normals[adjacent])<.65)continue
        if(center.distanceToSquared(points[triangles[adjacent*3]])>radius2||!accept(adjacent))continue
        taken[adjacent]=1
        faces.push(adjacent)
      }
    }
    charts.push(project(points,triangles,faces,plane,Math.sqrt(surface/projected)))
  }
  const size=4096,{scale,placements}=pack(charts,size,4)
  const rows=new Uint32Array(points.length),indices=new Uint32Array(triangles.length),out=[]
  for(const [i,{coords,faces,h}] of charts.entries()){
    const {x,y,rotated}=placements[i]
    for(const p of coords){
      rows[p.id]=out.length/2
      const u=rotated?h-p.y:p.x,v=rotated?p.x:p.y
      out.push((x+scale*u)/size,(y+scale*v)/size)
    }
    for(const f of faces)for(let j=0;j<3;j++)indices[permutation[3*f+j]]=rows[triangles[3*f+j]]
  }
  const uv=Float32Array.from(out)
  const stats=auditLayout(uv,indices)
  return {uv,indices,stats:{...stats,charts:charts.length}}
}
