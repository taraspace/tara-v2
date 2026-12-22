import {weld} from './pattern-weld.js'
import {posePattern} from './pose-pattern.js'
import {addEdgeElastic} from './edge-elastic.js'
import {addGatherFolds} from './pattern-gathers.js'
import {addPleats,hemCoverage} from './pleat-physics.js'
import {requestBake} from './bake-request.js'
import {garmentURL,rememberBackend,supportedBackend} from './cloth-host.js'

export function encode(values){
  const bytes=new Uint8Array(values.buffer,values.byteOffset,values.byteLength)
  if(bytes.toBase64)return bytes.toBase64()
  let data=''
  for(let i=0;i<bytes.length;i+=8192)data+=String.fromCharCode(...bytes.subarray(i,i+8192))
  return btoa(data)
}

export function decodeMotion(result){
  if(Uint8Array.fromBase64)return new Float32Array(Uint8Array.fromBase64(result).buffer)
  const binary=atob(result),bytes=new Uint8Array(binary.length)
  for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i)
  return new Float32Array(bytes.buffer)
}

export {weld}

function gather(out,src,group){
  for(let d=0;d<3;d++){
    let sum=0
    for(const i of group)sum+=src[3*i+d]
    out.push(sum/group.length)
  }
}

export function garmentInput(body,frames,parts){
  const indices=[],pins=[],positions=[],fabric=[],anchors=[],folds=[],tacks=[]
  let low=Infinity,high=-Infinity
  const maps=parts.map(({pattern,poses,item,extra=[],reference=pattern.positions})=>{
    const {map,groups}=weld(pattern)
    const offset=positions.length/3
    const pinned=new Set([...pattern.pins,...extra])
    // Pleated skirts already follow the pelvis as a complete surface.
    // Stills can include manual pulls and must keep the caller's positions.
    const transport=frames.length>1&&!pattern.pleats
    const rest=[],fixedMask=[],initial=[]
    for(const group of groups){
      const id=offset+initial.length/3
      const fixed=group.filter(i=>pinned.has(i))
      if(transport){
        gather(rest,reference,group)
        fixedMask.push(Number(fixed.length>0))
      }
      gather(initial,poses[0],transport&&fixed.length?fixed:group)
      if(fixed.length){
        pins.push(id)
        anchors.push({poses,fixed})
      }
      const panel=pattern.groups[pattern.panelIds?.[group[0]]]?.id
      const p=(item.regions[panel]??item.regions.whole).physical
      const hem=hemCoverage(pattern,group[0])
      fabric.push(p.weight*(1+hem),(1+3*hem)*2**((p.bend-40)/25),2**(((p.warp+p.weft+p.shear)/3-60)/40),p.damping*.1)
    }
    const faces=[]
    for(let i=0;i<pattern.indices.length;i+=3){
      const a=map[pattern.indices[i]],b=map[pattern.indices[i+1]],c=map[pattern.indices[i+2]]
      if(a!==b&&a!==c&&b!==c)faces.push(a,b,c)
    }
    const joins=[]
    for(const [a,b,length,strength] of pattern.tacks??[])if(strength)
      joins.push([map[a],map[b],length,12*strength])
    const start=transport?posePattern(rest,faces,fixedMask,initial,joins):initial
    for(let i=0;i<start.length;i+=3){
      const y=start[i+1]
      low=Math.min(low,y);high=Math.max(high,y)
      positions.push(start[i],y,start[i+2])
    }
    for(const i of faces)indices.push(i+offset)
    for(let i=0;i<map.length;i++)map[i]+=offset
    if(pattern.elastic?.length)addEdgeElastic(pattern,map,pinned,tacks)
    if(pattern.gatherPress)addGatherFolds(pattern,map,folds)
    if(pattern.pleats)addPleats(pattern,map,folds,tacks)
    // Same two-particle distance spring as a pleat stitch, up to 12 N/m.
    for(const [a,b,length,k] of joins)tacks.push([a+offset,b+offset,length,k])
    return map
  })
  const targets=[]
  for(let k=0;k<frames.length;k++)for(const {poses,fixed} of anchors)gather(targets,poses[k],fixed)
  if(!pins.length)throw Error('Add a pinned edge or a pin to hold the garment.')
  // Keep a consistent collision topology over the full trajectory. Only
  // transfer the slice of the body that can reach the fabric.
  const vertices=new Map(),bodyIndices=[],t=body.triangles
  const inside=new Uint8Array(body.anchor.length/3)
  for(const p of frames)for(let i=0;i<inside.length;i++){
    const y=p[i*3+1]
    if(y>low-.15&&y<high+.15)inside[i]=1
  }
  for(let i=0;i<t.length;i+=3){
    if(!inside[t[i]]&&!inside[t[i+1]]&&!inside[t[i+2]])continue
    for(let k=i;k<i+3;k++){
      if(!vertices.has(t[k]))vertices.set(t[k],vertices.size)
      bodyIndices.push(vertices.get(t[k]))
    }
  }
  const xyz=new Float32Array(frames.length*vertices.size*3)
  let j=0
  for(const p of frames)for(const i of vertices.keys()){
    xyz[j++]=p[3*i];xyz[j++]=p[3*i+1];xyz[j++]=p[3*i+2]
  }
  const input={count:frames.length,indices,pins,bodyIndices,fabric,body:encode(xyz),
    positions:encode(Float32Array.from(positions)),targets:encode(Float32Array.from(targets))}
  if(folds.length>positions.length)throw Error('Too many crease constraints. Reduce pressed folds or overlapping seams.')
  if(folds.length)input.folds=folds
  if(tacks.length>positions.length)throw Error('Too many stitch constraints. Reduce elastic, pleats or garment tacks.')
  if(tacks.length)input.tacks=tacks
  return {input,maps}
}

export async function solveGarments({input,maps},signal,progress=()=>{},rebuild=false,interactive=true){
  let data,stats
  try{
    ({data,stats}=await requestBake(garmentURL,input,signal,progress,rebuild,msg=>{
      const data=decodeMotion(msg.result)
      const backend=msg.stats?.backend
      if(!supportedBackend(backend)||data.length!==input.count*3*input.fabric.length/4||!data.every(Number.isFinite))
        throw Error('Invalid NeDO motion result.')
      return {data,stats:msg.stats}
    },interactive))
  }catch(error){
    signal?.throwIfAborted()
    // Native NeDO (Metal/CUDA/Warp) is optional. Fall back to the pure-JS
    // XPBD solver so a garment can still be simulated without it.
    console.warn('NeDO service unavailable, using the JavaScript XPBD solver.',error?.message)
    const {solveGarmentXPBD}=await import('./xpbd-solver.js')
    ;({data,stats}=await solveGarmentXPBD(input,{signal,progress}))
  }
  rememberBackend(stats.backend)
  const stride=3*input.fabric.length/4
  function read(part,key,out){
    const map=maps[part]
    for(let i=0;i<map.length;i++){
      const j=key*stride+3*map[i]
      out[3*i]=data[j];out[3*i+1]=data[j+1];out[3*i+2]=data[j+2]
    }
  }
  return {read,stats}
}

export async function settlePattern(packet,signal,base,progress,rebuild=false,interactive=true){
  const {read,stats}=await solveGarments(packet,signal,progress,rebuild,interactive)
  const positions=new Array(base.length)
  read(0,0,positions)
  let total=0
  for(let i=0;i<base.length;i+=3)total+=Math.hypot(positions[i]-base[i],positions[i+1]-base[i+1],positions[i+2]-base[i+2])
  stats.meanMovementMm=3000*total/base.length
  return {positions,stats}
}
