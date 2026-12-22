// Pure-JavaScript XPBD cloth solver used as a fallback when the native NeDO
// service is unavailable. It consumes the exact packet produced by
// garmentInput() in nedo.js: base64 positions, body and pin targets, welded
// triangle indices, pins, tacks and fabric groups. No WebGPU or native code.
import {MeshBVH} from 'three-mesh-bvh'
import {BufferGeometry,Float32BufferAttribute,Vector3} from 'three'

const decode=bytes=>{
  if(Uint8Array.fromBase64)return new Float32Array(Uint8Array.fromBase64(bytes).buffer)
  const binary=atob(bytes),data=new Uint8Array(binary.length)
  for(let i=0;i<binary.length;i++)data[i]=binary.charCodeAt(i)
  return new Float32Array(data.buffer)
}
const length=(x,y,z)=>Math.sqrt(x*x+y*y+z*z)

function uniqueEdges(indices,count){
  const seen=new Set(),edges=[]
  for(let i=0;i<indices.length;i+=3){
    const tri=[indices[i],indices[i+1],indices[i+2]]
    for(let e=0;e<3;e++){
      const a=tri[e],b=tri[(e+1)%3]
      const key=a<b?a*count+b:b*count+a
      if(seen.has(key))continue
      seen.add(key)
      edges.push(a,b)
    }
  }
  return edges
}

function bodyBVH(body,bodyIndices){
  if(!bodyIndices?.length)return null
  const geometry=new BufferGeometry()
  geometry.setAttribute('position',new Float32BufferAttribute(body,3))
  geometry.setIndex(bodyIndices)
  return new MeshBVH(geometry,{maxLeafSize:8})
}

/** Solve one NeDO garment packet in JavaScript. Returns {data,stats}. */
export async function solveGarmentXPBD(input,{signal,progress=()=>{},steps=140,substeps=4,gravity=9.81,clearanceMm=1.6}={}){
  const started=performance.now()
  const positions=decode(input.positions),count=positions.length/3
  const frames=input.count||1
  const body=decode(input.body),targets=decode(input.targets)
  const indices=input.indices??[]
  const edges=uniqueEdges(indices,count)
  const rest=new Float32Array(edges.length/2)
  for(let i=0;i<rest.length;i++){
    const a=edges[2*i]*3,b=edges[2*i+1]*3
    rest[i]=length(positions[a]-positions[b],positions[a+1]-positions[b+1],positions[a+2]-positions[b+2])
  }
  const tacks=input.tacks??[]
  const pins=new Set(input.pins??[])
  const fabric=input.fabric??[]
  const data=new Float32Array(frames*count*3)
  const current=Float32Array.from(positions)
  const prev=Float32Array.from(positions)
  const dt=1/300,dtSub=dt/substeps
  const damping=.02
  const target=new Vector3(),point=new Vector3(),closest=new Vector3()
  let bvh=bodyBVH(body,bodyIndicesFor(input,0,body.length)),bodyOffset=0
  const clearance=clearanceMm*.001
  const totalSteps=steps*frames
  let done=0
  for(let frame=0;frame<frames;frame++){
    bodyOffset=frame*body.length/frames
    if(frame)bvh=bodyBVH(body.subarray(bodyOffset),input.bodyIndices)
    for(let step=0;step<steps;step++){
      signal?.throwIfAborted()
      for(let sub=0;sub<substeps;sub++){
        for(let i=0;i<count;i++){
          const k=3*i
          if(pins.has(i)){
            const t=frame*targets.length/frames
            if(targets.length>=3*(i+1)){
              current[k]=targets[t+3*i]??current[k]
              current[k+1]=targets[t+3*i+1]??current[k+1]
              current[k+2]=targets[t+3*i+2]??current[k+2]
            }
            prev[k]=current[k];prev[k+1]=current[k+1];prev[k+2]=current[k+2]
            continue
          }
          const vx=(current[k]-prev[k])*(1-damping),vy=(current[k+1]-prev[k+1])*(1-damping),vz=(current[k+2]-prev[k+2])*(1-damping)
          prev[k]=current[k];prev[k+1]=current[k+1];prev[k+2]=current[k+2]
          current[k]+=vx;current[k+1]+=vy-gravity*dtSub*dtSub;current[k+2]+=vz
        }
        for(let i=0;i<rest.length;i++){
          const a=edges[2*i]*3,b=edges[2*i+1]*3
          const dx=current[a]-current[b],dy=current[a+1]-current[b+1],dz=current[a+2]-current[b+2]
          const d=length(dx,dy,dz)
          if(d<1e-9)continue
          const diff=(d-rest[i])/d*.5
          const pa=pins.has(edges[2*i]),pb=pins.has(edges[2*i+1])
          const wa=pa?0:1,wb=pb?0:1,sum=wa+wb
          if(!sum)continue
          current[a]-=dx*diff*(wa/sum);current[a+1]-=dy*diff*(wa/sum);current[a+2]-=dz*diff*(wa/sum)
          current[b]+=dx*diff*(wb/sum);current[b+1]+=dy*diff*(wb/sum);current[b+2]+=dz*diff*(wb/sum)
        }
        for(const [a,b,mm,strength] of tacks){
          const ka=a*3,kb=b*3
          const dx=current[ka]-current[kb],dy=current[ka+1]-current[kb+1],dz=current[ka+2]-current[kb+2]
          const d=length(dx,dy,dz)
          if(d<1e-9)continue
          const restMm=Math.max(.1,mm||3)*.001,k=Math.min(1,Math.max(0,strength??1))*.35
          const diff=(d-restMm)/d*k
          const pa=pins.has(a),pb=pins.has(b),wa=pa?0:1,wb=pb?0:1,sum=wa+wb
          if(!sum)continue
          current[ka]-=dx*diff*(wa/sum);current[ka+1]-=dy*diff*(wa/sum);current[ka+2]-=dz*diff*(wa/sum)
          current[kb]+=dx*diff*(wb/sum);current[kb+1]+=dy*diff*(wb/sum);current[kb+2]+=dz*diff*(wb/sum)
        }
        if(bvh){
          for(let i=0;i<count;i++){
            const k=3*i
            if(pins.has(i))continue
            point.set(current[k],current[k+1],current[k+2])
            const hit=bvh.closestPointToPoint(point,target)
            if(hit&&hit.distance<clearance){
              closest.copy(hit.point)
              const nx=point.x-closest.x,ny=point.y-closest.y,nz=point.z-closest.z
              const d=length(nx,ny,nz)
              if(d>1e-9){
                const push=(clearance-d)/d
                current[k]+=nx*push;current[k+1]+=ny*push;current[k+2]+=nz*push
              }else current[k+1]+=clearance
            }
          }
        }
      }
      done++
      progress(Math.min(99,Math.round(100*done/totalSteps)))
      if(step%12===0)await new Promise(resolve=>setTimeout(resolve,0))
    }
    data.set(current,frame*count*3)
  }
  const seconds=(performance.now()-started)/1000
  return {data,stats:{backend:'cpu',device:'JavaScript XPBD',seconds,cached:false,meanMovementMm:0}}
}

function bodyIndicesFor(input,frame,length){
  // bodyIndices already index into the full body vertex stream. When several
  // frames share one body layout the same index list is reused.
  return input.bodyIndices??[]
}
