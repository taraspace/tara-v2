// Read geometry only. Materials, external resources, scripts and animation
// tracks in an artist's file are never needed for point correspondence.
import {Matrix4,Vector3,Quaternion,ShapeUtils,Vector2} from 'three'
const maxPoints=800000,maxCorners=4800000
function valid(ok,text){if(!ok)throw Error(text)}
function check(mesh,pointLimit=maxPoints,cornerLimit=maxCorners){
  const {positions:p,uv,triangles:i,tex:t}=mesh
  valid(p.length>=9&&p.length<=pointLimit*3&&i.length>=3&&i.length<=cornerLimit,'Choose a triangulated or polygonal surface under 800,000 points.')
  valid(p.every(x=>Number.isFinite(x)&&Math.abs(x)<1e7)&&uv.every(x=>Number.isFinite(x)&&Math.abs(x)<1e4),'Invalid mesh coordinates.')
  valid(i.every(x=>x>=0&&3*x<p.length)&&t.every(x=>x===-1||x>=0&&2*x<uv.length),'Out-of-range face indices.')
  return mesh
}
function index(str,n,allowEmpty=false){
  if(allowEmpty&&!str)return -1
  const i=Number(str)
  valid(Number.isInteger(i)&&i!==0&&Math.abs(i)<=n,'Invalid OBJ index')
  return i<0?n+i:i-1
}
// Project along the dominant component of the polygon normal. Keep the
// original fan for convex faces, including the template's existing diagonals.
function concaveFaces(points,ids){
  let x=0,y=0,z=0,scale=0
  for(let j=0,k=ids.length-1;j<ids.length;k=j++){
    const a=ids[k]*3,b=ids[j]*3
    const dx=points[a]-points[b],dy=points[a+1]-points[b+1],dz=points[a+2]-points[b+2]
    scale=Math.max(scale,dx*dx+dy*dy+dz*dz)
    x+=(points[a+1]-points[b+1])*(points[a+2]+points[b+2])
    y+=(points[a+2]-points[b+2])*(points[a]+points[b])
    z+=(points[a]-points[b])*(points[a+1]+points[b+1])
  }
  // Near-collinear template vertices have no stable projection. Preserve
  // the original diagonal for those and for folded, non-planar faces.
  const normal=[x,y,z],length=Math.hypot(x,y,z)
  if(!(length>scale*1e-6))return null
  const magnitude=normal.map(Math.abs)
  const axis=magnitude.indexOf(Math.max(...magnitude))
  const a=(axis+1)%3,b=(axis+2)%3
  const sign=Math.sign(normal[axis])
  const n=ids.length
  for(let j=0;j<n;j++){
    const i0=ids[(j+n-1)%n]*3,i1=ids[j]*3,i2=ids[(j+1)%n]*3
    const turn=(points[i1+a]-points[i0+a])*(points[i2+b]-points[i1+b])-
      (points[i1+b]-points[i0+b])*(points[i2+a]-points[i1+a])
    if(turn*sign>=0)continue
    const first=ids[0]*3,tolerance=1e-5*Math.sqrt(scale)*length
    for(const id of ids){
      const k=id*3
      const distance=x*(points[k]-points[first])+y*(points[k+1]-points[first+1])+z*(points[k+2]-points[first+2])
      if(Math.abs(distance)>tolerance)return null
    }
    const contour=ids.map(i=>new Vector2(points[i*3+a],points[i*3+b]))
    const triangles=ShapeUtils.triangulateShape(contour,[])
    if(triangles.length!==n-2)return null
    // Earcut emits counter-clockwise corners on the projected plane.
    if(sign<0)for(const tri of triangles)tri.reverse()
    return triangles
  }
  return null
}
export function readOBJ(input){
  const s=typeof input==='string'?input:new TextDecoder().decode(input)
  const p=[],uv=[],faces=[],tex=[],ids=[],coords=[]
  let name='',start=0,first=-1
  // Single-pass line scanner avoids allocating a second list of all strings.
  while(start<s.length){
    let end=s.indexOf('\n',start)
    if(end<0)end=s.length
    const line=s.slice(start,end).trim()
    start=end+1
    if(!line||line[0]==='#'||!['v','o','f'].includes(line[0]))continue
    const row=line.split('#',1)[0].trim().split(/\s+/)
    if(row[0]==='v'){
      valid(row.length>=4&&p.length<maxPoints*3,'Invalid or oversized OBJ position array.')
      p.push(+row[1],+row[2],+row[3])
    }else if(row[0]==='vt'){
      valid(row.length>=3&&uv.length<maxPoints*4,'Invalid or oversized OBJ texture array.')
      uv.push(+row[1],+row[2])
    }else if(row[0]==='o'){
      if(!name)name=row.slice(1).join(' ').slice(0,100)
      // Native Surface model exports put the body first and the outfit,
      // teeth and hair under different OBJ objects.
      if(first===0&&name==='Fitted body'&&faces.length)break
      if(first<0)first=p.length
    }else if(row[0]==='f'){
      const n=row.length-1
      valid(n>=3&&row.length<4096&&faces.length+3*(n-2)<=maxCorners,'Invalid or oversized OBJ polygon.')
      ids.length=coords.length=0
      for(let j=1;j<row.length;j++){
        const [pos,coord]=row[j].split('/')
        ids.push(index(pos,p.length/3))
        coords.push(index(coord,uv.length/2,true))
      }
      const tris=n>3&&concaveFaces(p,ids)
      if(tris){
        for(const tri of tris)for(const j of tri){
          faces.push(ids[j])
          tex.push(coords[j])
        }
      }else for(let j=2;j<n;j++){
        faces.push(ids[0],ids[j-1],ids[j])
        tex.push(coords[0],coords[j-1],coords[j])
      }
    }
  }
  return check({format:'OBJ',name,positions:new Float32Array(p),uv:new Float32Array(uv),triangles:new Uint32Array(faces),tex:new Int32Array(tex)})
}
const lanes={SCALAR:1,VEC2:2,VEC3:3,VEC4:4,MAT4:16}
const encoding={5120:['getInt8',1,127],5121:['getUint8',1,255],5122:['getInt16',2,32767],5123:['getUint16',2,65535],5125:['getUint32',4,4294967295],5126:['getFloat32',4,1]}
export function readGLB(bytes,{scan=false}={}){
  // Dense scan inputs are reduced in a temporary worker. Correspondence
  // imports still require the full template and retain the original limits.
  const pointLimit=scan?5000000:maxPoints,cornerLimit=scan?30000000:maxCorners
  const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
  valid(v.byteLength>28&&v.getUint32(0,true)===0x46546c67&&v.getUint32(4,true)===2&&v.getUint32(8,true)===v.byteLength,'Expected a valid GLB 2.0 file.')
  const jsonSize=v.getUint32(12,true)
  valid(jsonSize>0&&jsonSize<=16e6&&jsonSize+28<=bytes.length&&v.getUint32(16,true)===0x4e4f534a,'Invalid GLB scene description.')
  const raw=JSON.parse(new TextDecoder().decode(bytes.subarray(20,20+jsonSize)))
  const offset=jsonSize+28,length=v.getUint32(offset-8,true)
  valid(length+offset<=bytes.length&&v.getUint32(offset-4,true)===0x004e4942&&raw.buffers?.length===1&&!raw.buffers[0].uri,'Choose a GLB with one embedded binary buffer.')
  function values(idx,components,kind){
    const a=raw.accessors?.[idx],view=raw.bufferViews?.[a?.bufferView]
    const spec=encoding[a?.componentType]
    valid(view&&view.buffer===0&&spec&&lanes[a.type]===components&&!a.sparse&&!view.extensions?.EXT_meshopt_compression,'Use ordinary uncompressed GLB geometry.')
    const [method,size,range]=spec,n=a.count
    valid(Number.isInteger(n)&&n>0&&n<=(kind==='index'?cornerLimit:pointLimit),scan?'Use a scan with at most 5 million vertices and 10 million triangles.':'Invalid GLB point count.')
    const stride=view.byteStride??components*size,start=a.byteOffset??0,base=view.byteOffset??0
    const end=start+(n-1)*stride+size*components
    valid([stride,start,base,view.byteLength].every(x=>Number.isSafeInteger(x)&&x>=0)&&stride>=components*size&&end<=view.byteLength&&base+end<=length,'Truncated GLB accessor.')
    if(kind==='index')valid([5121,5123,5125].includes(a.componentType)&&!a.normalized,'Invalid GLB triangle indices.')
    const result=kind==='index'?new Uint32Array(n):new Float32Array(n*components)
    for(let i=0,d=0;i<n;i++)for(let k=0;k<components;k++){
      const x=v[method](offset+base+start+i*stride+k*size,true)
      result[d++]=a.normalized?Math.max(-1,x/range):x
    }
    return result
  }
  const nodes=raw.nodes||[]
  valid(nodes.length>0&&nodes.length<64000,'Invalid scene node count.')
  const parent=new Int32Array(nodes.length).fill(-1)
  for(const [i,node] of nodes.entries())for(const j of node.children||[]){
    valid(Number.isInteger(j)&&j>=0&&j<nodes.length&&parent[j]<0,'Invalid GLB hierarchy.')
    parent[j]=i
  }
  const world=[]
  function matrix(i,depth=0){
    valid(depth<512&&nodes[i],'Invalid GLB scene graph.')
    if(world[i])return world[i]
    const node=nodes[i]
    const m=node.matrix?new Matrix4().fromArray(node.matrix):
      new Matrix4().compose(new Vector3().fromArray(node.translation||[0,0,0]),new Quaternion().fromArray(node.rotation||[0,0,0,1]),new Vector3().fromArray(node.scale||[1,1,1]))
    if(parent[i]>=0)m.premultiply(matrix(parent[i],depth+1))
    valid(m.elements.every(Number.isFinite),'Invalid GLB transforms.')
    return world[i]=m
  }
  // An explicitly selected scene limits which instances can be fitted.
  // Assets without a default scene keep the existing whole-file selection.
  const active=new Set()
  if(raw.scene!==undefined){
    const scene=raw.scenes?.[raw.scene]
    valid(Number.isInteger(raw.scene)&&scene&&Array.isArray(scene.nodes??[]),'Invalid default GLB scene.')
    const pending=[...(scene.nodes??[])]
    while(pending.length){
      const i=pending.pop()
      valid(Number.isInteger(i)&&nodes[i],'Invalid GLB scene node.')
      if(active.has(i))continue
      active.add(i)
      for(const child of nodes[i].children??[])pending.push(child)
    }
  }
  const candidates=[]
  for(let i=0;i<nodes.length;i++){
    if(raw.scene!==undefined&&!active.has(i))continue
    const node=nodes[i],m=raw.meshes?.[node.mesh]
    if(!m)continue
    for(const prim of m.primitives){
      if((prim.mode??4)!==4||prim.attributes?.POSITION===undefined)continue
      const count=raw.accessors?.[prim.attributes.POSITION]?.count
      const name=(node.name||m.name||'').slice(0,128)
      const main=/fitted[_ ]body|combined_lod0_mesh/i.test(name)
      candidates.push({name,i,prim,count,main})
    }
  }
  valid(candidates.length,'The GLB contains no triangle geometry.')
  const {name,i,prim}=candidates.sort((a,b)=>Number(b.main)-Number(a.main)||b.count-a.count)[0]
  const positions=values(prim.attributes.POSITION,3)
  const p=new Vector3(),m=matrix(i)
  const skin=raw.skins?.[nodes[i].skin],sets=[]
  for(let s=0;skin&&prim.attributes['JOINTS_'+s]!==undefined&&prim.attributes['WEIGHTS_'+s]!==undefined;s++)
    sets.push({joints:values(prim.attributes['JOINTS_'+s],4),weights:values(prim.attributes['WEIGHTS_'+s],4)})
  // glTF is always in metres, with Y up. Internal fit coordinates use cm.
  if(sets.length){
    // A skinned mesh is drawn where its joints put it. That pose can differ
    // from the node transform in rotation and scale.
    valid(sets.every(s=>s.joints.length===4*positions.length/3&&s.weights.length===s.joints.length),'Invalid GLB skin.')
    const inverse=skin.inverseBindMatrices!==undefined&&values(skin.inverseBindMatrices,16)
    const bones=skin.joints.map((j,k)=>inverse?new Matrix4().fromArray(inverse,16*k).premultiply(matrix(j)):matrix(j))
    const q=new Vector3()
    const held=(j,joint)=>{
      valid(bones[joint],'Invalid GLB skin.')
      return p.fromArray(positions,j).applyMatrix4(bones[joint])
    }
    for(let j=0,k=0;j<positions.length;j+=3,k+=4){
      let sum=0
      q.set(0,0,0)
      for(const {joints,weights} of sets)for(let d=k;d<k+4;d++)if(weights[d]>0){
        q.addScaledVector(held(j,joints[d]),weights[d])
        sum+=weights[d]
      }
      // Three.js gives a vertex without weights to its first listed joint.
      if(!sum){q.copy(held(j,sets[0].joints[k]));sum=1}
      q.multiplyScalar(100/sum).toArray(positions,j)
    }
  }else for(let j=0;j<positions.length;j+=3)p.fromArray(positions,j).applyMatrix4(m).multiplyScalar(100).toArray(positions,j)
  const uv=!scan&&prim.attributes.TEXCOORD_0!=null?values(prim.attributes.TEXCOORD_0,2):new Float32Array(0)
  const triangles=prim.indices!=null?values(prim.indices,1,'index'):Uint32Array.from({length:positions.length/3},(_,i)=>i)
  valid(triangles.length%3===0,'Incomplete triangle in GLB.')
  const tex=scan?new Int32Array(0):uv.length?Int32Array.from(triangles):new Int32Array(triangles.length).fill(-1)
  const joints=new Map()
  if(skin)for(const j of skin.joints){
    const id=nodes[j]?.name
    if(id&&typeof id==='string'){
      const pos=new Vector3(),q=new Quaternion(),scale=new Vector3()
      matrix(j).decompose(pos,q,scale)
      joints.set(id,{position:pos.toArray(),rotation:q.normalize().toArray()})
    }
  }
  return check({format:'GLB',name,positions,uv,triangles,tex,joints,primitiveCount:candidates.length},pointLimit,cornerLimit)
}
export async function readGeometry(file){
  valid(file.size<=160e6&&file.size>0,'Choose a mesh up to 160 MB.')
  const bytes=new Uint8Array(await file.arrayBuffer())
  return bytes[0]===103&&bytes[1]===108?readGLB(bytes):readOBJ(bytes)
}
