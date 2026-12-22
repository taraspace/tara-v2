import {N,stride} from '../curves.js'
import {simulate,dt} from '../dynamics.js'

// Geometry is in metres. Include the bends between root, middle and tip so
// opposing phases of a ringlet do not collapse onto the same straight axis.
const spans=12,coords=3*(spans+1),shapeSize=coords+9+3+15

function describe({out,ids,holds,zones,cut,inner},i,row,arc){
  const start=i*stride,id=ids[i],hold=holds[id]
  let len=0,route=0
  for(let j=1;j<N;j++){
    const k=start+j*3
    const x=out[k]-out[k-3],y=out[k+1]-out[k-2],z=out[k+2]-out[k-1]
    len+=Math.sqrt(x*x+y*y+z*z)
    arc[j]=len
    // The approach to the shoulder determines the route. An end can
    // curl all the way back across the body after the first contact.
    if(!route&&out[k+1]<1.53&&Math.abs(out[k+2])>.012)route=out[k+2]<0?1:2
  }
  for(let j=0,k=1;j<=spans;j++){
    const s=len*(j/spans)
    while(k<N-1&&arc[k]<s)k++
    const t=(s-arc[k-1])/(arc[k]-arc[k-1]||1)
    const a=start+(k-1)*3
    for(let d=0;d<3;d++)row[3*j+d]=out[a+d]+(out[a+d+3]-out[a+d])*t
  }
  // Signed second differences preserve curl direction. A separate length
  // coordinate distinguishes tight coils and paths shortened by scissors.
  for(let j=0;j<3;j++)for(let d=0;d<3;d++){
    const k=3*(5+3*j)+d
    row[coords+j*3+d]=.65*(row[k-3]-2*row[k]+row[k+3])
  }
  row[coords+9]=len*.45
  row[coords+10]=hold*.20
  row[coords+11]=inner?.[i] ? .008 : 0
  // The deformation and card paths use the original station indices.
  // Protect these correspondences when scissors or a collar have moved
  // the same physical bend to a different point along the sample array.
  for(let j=0;j<5;j++)for(let d=0;d<3;d++)row[coords+12+3*j+d]=out[start+(j*4+4)*3+d]*1.5

  // Hard seams persist at both levels. Detect the side from the sweep
  // leaving the roots (many roots sit on the centreline). In tied styles
  // look earlier, before the hair converges. The procedural braid has
  // three known alternating lanes, identified by authored guide, not fiber.
  const tied=cut==='braid'||cut==='tail'
  const side=tied?row[0]+row[3]+row[6]:row[3]+row[6]+row[9]+row[12]
  const lane=cut==='braid'?id%3:0
  const pin=hold>=Math.fround(.95)?2:hold>=.75?1:0
  return ((((zones[id]*3+pin)*3+route)*2+(side<0?1:0))*3+lane)
}

function dist(a,b){
  let r=0
  for(let j=0;j<a.length;j++){
    const d=a[j]-b[j]
    r+=d*d
  }
  return r
}

// This is the actual member nearest the centroid, not an averaged curve.
// Prioritize total error plus a worst-case term so outlying wisps can
// retain their own shape even when they only contain a handful of hairs.
function analyse(rows,members,seam){
  const mean=new Float64Array(rows[members[0]].length)
  for(const i of members){
    const row=rows[i]
    for(let j=0;j<row.length;j++)mean[j]+=row[j]
  }
  for(let j=0;j<mean.length;j++)mean[j]/=members.length
  let near=Infinity,far=-1,error=0,rep,pole
  for(const i of members){
    const d=dist(rows[i],mean)
    if(d<near){near=d;rep=i}
    if(d>far){far=d;pole=i}
    error+=d
  }
  return {members,seam,rep,pole,mean,score:members.length===1?0:error+4*far+.00025*members.length}
}

// Bisect along a farthest-point direction, then refine with a local
// two-means step. Source IDs are soft hints worth ~3 mm RMS of separation.
// They can never override a hard seam or glue very distant fibers together.
function split(rows,node,hints){
  let left,right,a=rows[node.pole],b=node.mean
  const normal=new Float64Array(a.length)
  for(let pass=0;pass<2;pass++){
    let threshold=0
    for(let j=0;j<a.length;j++){
      normal[j]=a[j]-b[j]
      threshold+=normal[j]*(pass===0?b[j]:(a[j]+b[j])*.5)
    }
    const l=[],r=[]
    const ha=hints?.[left?.rep??node.pole]
    const hb=hints?.[right?.rep??node.rep]
    for(const i of node.members){
      let projection=0
      const row=rows[i]
      for(let j=0;j<row.length;j++)projection+=row[j]*normal[j]
      const hint=hints?.[i]
      if(hint>=0&&ha!==hb){
        if(hint===ha)projection+=.0001
        if(hint===hb)projection-=.0001
      }
      if(projection>threshold)l.push(i)
      else r.push(i)
    }
    if(!l.length||!r.length){
      if(pass)break
      // Coincident paths can occur on duplicated roots. Keep source locks
      // together where possible, breaking ties by stable fiber key.
      const ids=hints?node.members.slice().sort((a,b)=>hints[a]-hints[b]):node.members
      const mid=ids.length>>1
      return [analyse(rows,ids.slice(0,mid),node.seam),analyse(rows,ids.slice(mid),node.seam)]
    }
    left=analyse(rows,l,node.seam)
    right=analyse(rows,r,node.seam)
    a=left.mean;b=right.mean
  }
  return [left,right]
}

// The first split in a tree can separate two nearly identical hairs. Let
// each fiber switch to a closer representative across those early cuts.
// Triangle inequality prunes a short candidate list. Representatives keep
// themselves, guaranteeing every output group remains nonempty.
function refine(nodes,rows,keys,hints){
  const n=nodes.length,next=nodes.map(()=>[])
  const pairs=new Float32Array(n*n)
  for(let i=0;i<n;i++){
    const a=nodes[i],p=rows[a.rep],near=[]
    for(let j=0;j<n;j++){
      const b=nodes[j]
      if(i===j||a.seam!==b.seam)continue
      if(j>i)pairs[i*n+j]=pairs[j*n+i]=dist(p,rows[b.rep])
      near.push(j)
    }
    near.sort((j,k)=>pairs[i*n+j]-pairs[i*n+k])
    if(near.length>12)near.length=12
    for(const id of a.members){
      let best=i
      if(id!==a.rep){
        const hint=hints?.[id],v=rows[id]
        let score=dist(v,p)+(hint>=0&&hints[a.rep]!==hint ? .0002 : 0)
        const limit=4*score
        for(const j of near){
          if(pairs[i*n+j]>limit)break
          const r=nodes[j].rep
          const error=dist(v,rows[r])+(hint>=0&&hints[r]!==hint ? .0002 : 0)
          if(error<score){best=j;score=error}
        }
      }
      next[best].push(id)
    }
  }
  for(let i=0;i<n;i++){
    next[i].sort((a,b)=>keys ? keys[a]-keys[b]||a-b : a-b)
    nodes[i]=analyse(rows,next[i],nodes[i].seam)
  }
}

function partition(rows,seams,target,hints,keys){
  const nodes=Array.from(seams,([seam,members])=>analyse(rows,members,seam))
  while(nodes.length<target){
    let best=0
    for(let j=1;j<nodes.length;j++)if(nodes[j].score>nodes[best].score)best=j
    if(!nodes[best].score)break
    const [a,b]=split(rows,nodes[best],hints)
    nodes[best]=a
    nodes.push(b)
  }
  refine(nodes,rows,keys,hints)
  return nodes
}

// Give each representative a separate strand in a collision-free probe
// scene. No follower links are used. Compare the relative motion of the
// shaft and tip through yaw, nod, braking and wind, in addition to shape.
function motionFeatures({out,ids,holds},nodes,rows){
  const count=nodes.length,rest=new Float32Array(count*stride)
  const pins=new Float32Array(count)
  const features=nodes.map(({rep},i)=>{
    rest.set(out.subarray(rep*stride,(rep+1)*stride),i*stride)
    pins[i]=holds[ids[rep]]
    const row=new Float32Array(shapeSize+36)
    row.set(rows[rep])
    return row
  })
  const options={stiffness:53,damping:16,wind:0}
  const solver=simulate({out:rest,holds:pins},options)
  const pulses=[{x:0,y:60,z:0},{x:60,y:0,z:0},{x:-60,y:-60,z:0},{x:0,y:0,z:0}]
  const noForce=[0,0,0]
  for(let phase=0;phase<pulses.length;phase++){
    if(phase===3)options.wind=90
    for(let k=0;k<6;k++)solver.step(dt*(6*phase+k),0,noForce,pulses[phase])
    for(let i=0;i<count;i++){
      let k=shapeSize+phase*9
      for(const j of [8,16,N-1]){
        const p=4*(i*N+j)
        // The short probe only moves by millimetres. Weight a 1 mm
        // difference in response like 6 mm of rest shape divergence.
        for(let d=0;d<3;d++)features[i][k++]=solver.delta[p+d]*6
      }
    }
  }
  return features
}

function append(map,key,value){
  if(!map.has(key))map.set(key,[])
  map.get(key).push(value)
}

// Reuse whole-curve geometry and seam constraints for editable guides.
// At import there is no motion hierarchy yet, only root-to-tip paths.
export function groupTracks(input,target){
  const {out,ids,holds,zones,keys,sourceLocks,inner}=input
  const n=ids.length
  if(n>20000||out.length!==n*stride||keys.length!==n||
    (sourceLocks&&sourceLocks.length!==n)||(inner&&inner.length!==n))throw Error('Invalid lock inputs')
  const order=Array.from({length:n},(_,i)=>i).sort((a,b)=>keys[a]-keys[b]||a-b)
  const data=new Float32Array(n*shapeSize),rows=new Array(n)
  const seams=new Map(),arc=new Float64Array(N)
  for(const i of order){
    const id=ids[i]
    if(id>=holds.length||id>=zones.length||zones[id]>3||!Number.isFinite(holds[id]))throw Error('Invalid lock guide')
    const row=rows[i]=data.subarray(i*shapeSize,(i+1)*shapeSize)
    const seam=describe(input,i,row,arc)
    if(!Number.isFinite(arc[N-1]))throw Error('Invalid lock coordinates')
    append(seams,seam,i)
  }
  return {nodes:partition(rows,seams,Math.min(n,target),sourceLocks,keys),rows}
}

// Build from the final settled and trimmed fibers. Members and representatives
// index input fibers. parentRepresentatives index fine locks. Four sections,
// three pin bands, three routes, two sides and three braid lanes cap hard
// seams at 216 so even the coarse solve can always respect them.
export function clusterLocks(input){
  const {keys,ids}=input
  const {nodes:fine,rows}=groupTracks(input,Math.min(960,Math.round(4*Math.sqrt(ids.length))))
  fine.sort((a,b)=>keys[a.members[0]]-keys[b.members[0]])
  const representatives=Uint16Array.from(fine,node=>node.rep)
  const groups=fine.map(node=>node.members)
  const parent=new Uint16Array(fine.length),candidates=new Map()
  fine.forEach(({seam},i)=>append(candidates,seam,i))
  const target=Math.min(240,Math.ceil(fine.length*.275))
  const parents=candidates.size===fine.length?
    Array.from(candidates,([,members])=>({members,rep:members[0]})):
    partition(motionFeatures(input,fine,rows),candidates,target)
  const parentRepresentatives=Uint16Array.from(parents,node=>node.rep)
  parents.forEach(({members},i)=>{for(const lock of members)parent[lock]=i})
  return {groups,representatives,parent,parentCount:parents.length,parentRepresentatives,
    seams:Uint16Array.from(fine,node=>node.seam)}
}
