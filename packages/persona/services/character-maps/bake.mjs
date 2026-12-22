// Both thickness and occlusion are quantized after single-precision ray
// tracing. Round intermediate operations too, including tangent transforms.
import {Worker,workerData} from 'node:worker_threads'
import {availableParallelism} from 'node:os'
import {once} from 'node:events'

const f=Math.fround
const shared=count=>new Float32Array(new SharedArrayBuffer(4*count))
const point=(p,i)=>[p[3*i],p[3*i+1],p[3*i+2]]
const mul=(v,s)=>[f(v[0]*s),f(v[1]*s),f(v[2]*s)]
const add=(a,b)=>[f(a[0]+b[0]),f(a[1]+b[1]),f(a[2]+b[2])]
const cross=(a,b)=>[f(f(a[1]*b[2])-f(a[2]*b[1])),f(f(a[2]*b[0])-f(a[0]*b[2])),f(f(a[0]*b[1])-f(a[1]*b[0]))]
const dot=(x,y,z,u,v,w)=>f(f(f(x*u)+f(y*v))+f(z*w))
const unit=([x,y,z])=>mul([x,y,z],f(1/Math.max(f(1e-12),f(Math.sqrt(dot(x,y,z,x,y,z))))))

// Heap-order BVH. Each node stores a box and a range of packed triangles.
// One build serves every worker, with no per-ray allocations in traversal.
function build(p,triangles){
  const count=triangles.length/3,leaves=2**Math.ceil(Math.log2(Math.max(1,count/8)))
  const boxes=shared(8*2*leaves),faces=shared(9*count)
  const centres=new Float32Array(3*count),order=Uint32Array.from({length:count},(_,i)=>i)
  for(let i=0;i<triangles.length;i+=3){
    const a=3*triangles[i],b=3*triangles[i+1],c=3*triangles[i+2]
    for(let k=0;k<3;k++)centres[i+k]=f(f(p[a+k]+p[b+k])+p[c+k])*f(1/3)
  }
  function split(node,start,end){
    const box=8*node
    boxes.fill(Infinity,box,box+3)
    boxes.fill(-Infinity,box+3,box+6)
    for(let j=start;j<end;j++){
      const i=3*order[j],a=3*triangles[i],b=3*triangles[i+1],c=3*triangles[i+2]
      for(let k=0;k<3;k++){
        const x=p[a+k],u=f(p[b+k]-x),v=f(p[c+k]-x)
        boxes[box+k]=Math.min(boxes[box+k],x,f(x+u),f(x+v))
        boxes[box+3+k]=Math.max(boxes[box+3+k],x,f(x+u),f(x+v))
        if(node>=leaves){
          faces[9*j+k]=x
          faces[9*j+3+k]=u
          faces[9*j+6+k]=v
        }
      }
    }
    if(node>=leaves){
      boxes[box+6]=start*9
      boxes[box+7]=end*9
      return
    }
    const extent=k=>f(boxes[box+3+k]-boxes[box+k])
    let axis=extent(0)>=extent(1)?0:1
    if(extent(2)>extent(axis))axis=2
    order.subarray(start,end).sort((i,j)=>centres[i*3+axis]-centres[j*3+axis])
    const mid=(start+end)>>>1
    split(node*2,start,mid)
    split(node*2+1,mid,end)
  }
  split(1,0,count)
  return {boxes,faces,leaves}
}

// Intersect a ray with a triangle specified by a corner and two edges.
function hit(a,i,x,y,z,dx,dy,dz,range){
  const ux=a[i+3],uy=a[i+4],uz=a[i+5],vx=a[i+6],vy=a[i+7],vz=a[i+8]
  const px=f(f(dy*vz)-f(dz*vy)),py=f(f(dz*vx)-f(dx*vz)),pz=f(f(dx*vy)-f(dy*vx))
  const det=dot(ux,uy,uz,px,py,pz)
  if(Math.abs(det)<f(1e-13))return range
  const ox=f(x-a[i]),oy=f(y-a[i+1]),oz=f(z-a[i+2])
  const u=f(dot(ox,oy,oz,px,py,pz)/det)
  if(u<0||u>1)return range
  const qx=f(f(oy*uz)-f(oz*uy)),qy=f(f(oz*ux)-f(ox*uz)),qz=f(f(ox*uy)-f(oy*ux))
  const v=f(dot(dx,dy,dz,qx,qy,qz)/det)
  if(v<0||f(u+v)>1)return range
  const t=f(dot(vx,vy,vz,qx,qy,qz)/det)
  return t>f(.00002)&&t<range?t:range
}

function tracer({boxes,faces,leaves}){
  const stack=new Uint32Array(32)
  return function cast(start,dx,dy,dz,range){
    const x=start[0],y=start[1],z=start[2],ix=f(1/dx),iy=f(1/dy),iz=f(1/dz)
    stack[0]=1
    let count=1
    while(count){
      const node=stack[--count],i=8*node
      const x0=f(f(boxes[i]-x)*ix),x1=f(f(boxes[i+3]-x)*ix)
      const y0=f(f(boxes[i+1]-y)*iy),y1=f(f(boxes[i+4]-y)*iy)
      const z0=f(f(boxes[i+2]-z)*iz),z1=f(f(boxes[i+5]-z)*iz)
      const near=Math.max(0,Math.min(x0,x1),Math.min(y0,y1),Math.min(z0,z1))
      const far=Math.min(range,Math.max(x0,x1),Math.max(y0,y1),Math.max(z0,z1))
      if(near>far)continue
      if(node<leaves){
        stack[count++]=node*2+1
        stack[count++]=node*2
      }else{
        for(let j=boxes[i+6],stop=boxes[i+7];j<stop;j+=9)
          range=hit(faces,j,x,y,z,dx,dy,dz,range)
      }
    }
    return range
  }
}

// Golden-angle disk projected onto each vertex's local tangent frame.
function directions(skin){
  const count=skin?48:192
  return Array.from({length:count},(_,i)=>{
    const phase=f(f(2.39996323)*i),t=f((i+.5)/count)
    const r=f((skin?f(.68):1)*f(Math.sqrt(t)))
    const h=skin?-Math.sqrt(f(1-f(r*r))):Math.sqrt(f(1-t))
    return [f(r*f(Math.cos(phase))),f(r*f(Math.sin(phase))),f(h)]
  })
}

const project=(t,b,n,d)=>f(f(f(t*d[0])+f(b*d[1]))+f(n*d[2]))
function trace({p,normals,tree,skin,out,first,stride}){
  const samples=directions(skin),depth=new Float32Array(48),cast=tracer(tree)
  const range=skin?f(.055):f(.38)
  for(let i=first;i<p.length/3;i+=stride){
    const n=unit(point(normals,i))
    const t=unit(cross(n,Math.abs(n[1])<f(.89)?[0,1,0]:[1,0,0])),b=cross(n,t)
    const origin=add(point(p,i),mul(n,skin?f(-.00012):f(.00026)))
    let far=0,near=0
    for(let k=0;k<samples.length;k++){
      const d=samples[k]
      const dx=project(t[0],b[0],n[0],d),dy=project(t[1],b[1],n[1],d),dz=project(t[2],b[2],n[2],d)
      const distance=cast(origin,dx,dy,dz,range)
      if(skin){
        depth[k]=f(distance*(-d[2]))+f(.00012)
      }else{
        far=f(far+Math.max(0,f(1-f(distance/range))))
        near=f(near+Math.max(0,f(1-f(distance/f(.028)))))
      }
    }
    if(skin){
      // Short paths reduce the influence of outliers near thin features.
      out[2*i+1]=Math.round(f(255*Math.min(1,f(depth.sort()[12]/f(.032)))))
    }else{
      out[2*i]=Math.round(f(255*f(1-f(far/samples.length))))
      out[2*i+1]=Math.round(f(255*f(1-f(near/samples.length))))
    }
  }
}

if(workerData?.task==='shade')trace(workerData)

export async function probes(p,normals,triangles,skin,signal){
  signal?.throwIfAborted()
  const tree=build(p,triangles),stride=Math.min(8,availableParallelism(),Math.ceil(p.length/3072))
  const out=new Uint8Array(new SharedArrayBuffer(p.length/3*2))
  const workers=[]
  try{
    // Interleave vertex indices to balance dense and open regions across
    // workers. Each worker writes a disjoint pair of bytes per vertex.
    await Promise.all(Array.from({length:stride},async(_,first)=>{
      const worker=new Worker(new URL(import.meta.url),{
        workerData:{task:'shade',p,normals,tree,skin,out,first,stride},execArgv:[]
      })
      workers.push(worker)
      const [code]=await once(worker,'exit',{signal})
      if(code)throw Error('Shading worker stopped.')
    }))
    signal?.throwIfAborted()
    return Buffer.from(out)
  }catch(error){
    await Promise.all(workers.map(worker=>worker.terminate()))
    signal?.throwIfAborted()
    throw error
  }
}
