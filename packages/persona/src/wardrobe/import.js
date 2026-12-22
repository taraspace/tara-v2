import * as T from 'three'
import {normals} from '../math/mesh.js'
import {min,max,abs,clamp,mix,vec,draw,weights,release} from './core.js'

// GLB byte imports are self-contained. In particular an embedded asset cannot
// trigger a second file request through an image or a buffer URI.
export async function readLocalGLB(input){
  if(typeof input?.arrayBuffer==='function')input=await input.arrayBuffer()
  if(ArrayBuffer.isView(input))input=new Uint8Array(input.buffer,input.byteOffset,input.byteLength).slice().buffer
  if(!(input instanceof ArrayBuffer)||input.byteLength<20)throw Error('Select a binary .glb garment.')
  const v=new DataView(input),u=i=>v.getUint32(i,true)
  if(u(0)!==0x46546c67||u(4)!==2||u(8)!==input.byteLength||u(16)!==0x4e4f534a||u(12)>input.byteLength-20)
    throw Error('Expected a valid GLB 2.0 file.')
  const doc=JSON.parse(new TextDecoder().decode(new Uint8Array(input,20,u(12))))
  for(const item of [...doc.buffers||[],...doc.images||[]]){
    if(item.uri&&!item.uri.startsWith('data:'))throw Error('Embed all images and buffers inside the GLB before importing.')
  }
  const manager=new T.LoadingManager()
  manager.setURLModifier(url=>{
    if(url.startsWith('blob:')||url.startsWith('data:'))return url
    throw Error('Only embedded GLB files are supported.')
  })
  const {GLTFLoader}=await import('three/addons/loaders/GLTFLoader.js')
  const product=await new GLTFLoader(manager).parseAsync(input,'')
  product.scene.updateMatrixWorld(true)
  return product.scene
}

// Compact median-split BVH. It is needed only while a garment is being fitted.
function searchSurface(body,slot){
  const p=body.anchor,t=body.triangles,ids=[],center=new Float32Array(t.length)
  for(let k=0;k<t.length;k+=3){
    const a=t[k]*3,b=t[k+1]*3,c=t[k+2]*3
    const x=abs((p[a]+p[b]+p[c])/3),y=(p[a+1]+p[b+1]+p[c+1])/3
    if(slot==='bottom'?x>.223||y>1.216:slot==='head'?y<1.28||x>.203:y<.69||y>1.53||x>.49)continue
    ids.push(k)
    for(let i=0;i<3;i++)center[k+i]=(p[a+i]+p[b+i]+p[c+i])/3
  }
  const tmp=vec()
  function build(ids){
    const box=new T.Box3()
    for(const k of ids)for(let i=0;i<3;i++)box.expandByPoint(tmp.fromArray(p,3*t[k+i]))
    if(ids.length<11)return {box,ids}
    const size=box.getSize(tmp),dim=size.x>size.y?(size.x>size.z?0:2):(size.y>size.z?1:2)
    ids.sort((a,b)=>center[a+dim]-center[b+dim])
    const mid=ids.length>>1
    return {box,left:build(ids.slice(0,mid)),right:build(ids.slice(mid))}
  }
  const root=build(ids),tri=new T.Triangle(),q=vec(),bary=vec(),near=vec()
  let best,found,point
  function distance(box){
    return tmp.copy(point).clamp(box.min,box.max).distanceToSquared(point)
  }
  function visit(node){
    if(node.ids){
      for(const k of node.ids){
        tri.a.fromArray(p,3*t[k]);tri.b.fromArray(p,3*t[k+1]);tri.c.fromArray(p,3*t[k+2])
        tri.closestPointToPoint(point,q)
        const d=q.distanceToSquared(point)
        if(d<best&&tri.getBarycoord(q,tmp)){
          best=d;found=k;near.copy(q);bary.copy(tmp)
        }
      }
      return
    }
    const l=distance(node.left.box),r=distance(node.right.box)
    if(l<=r){
      if(l<=best)visit(node.left)
      if(r<=best)visit(node.right)
    }else{
      if(r<=best)visit(node.right)
      if(l<=best)visit(node.left)
    }
  }
  return v=>{
    point=v;best=Infinity;found=-1
    visit(root)
    if(found<0)throw Error('Could not fit a malformed mesh vertex.')
    return {ids:[t[found],t[found+1],t[found+2]],coeff:bary.toArray(),near}
  }
}

function align(meshes,slot){
  const bounds=new T.Box3(),piece=new T.Box3()
  for(const mesh of meshes)bounds.union(piece.setFromBufferAttribute(mesh.geometry.attributes.position))
  const size=bounds.getSize(vec()),center=bounds.getCenter(vec()),ratio=size.x/max(.001,size.y)
  if(size.y<1e-6||size.x<1e-6)throw Error('Auto fit needs a garment oriented upright along +Y.')
  // Use the original aspect ratio to distinguish a top from a jacket or a
  // full-length trouser from a short skirt. Preserve relative accessory sizes.
  let top,width,height,depth,z
  if(slot==='outer'){
    top=1.457;width=max(.432,min(.987,.49*ratio));height=max(.399,min(.626,width/ratio));depth=.314;z=.033
  }else if(slot==='bottom'){
    top=1.066;width=min(.642,max(.403,.42*ratio));height=max(.318,min(.97,width/ratio));depth=.298;z=.02
  }else{
    top=1.743;width=min(.288,max(.198,ratio*.221));height=min(.468,max(.073,width/ratio));depth=.246;z=.018
  }
  const sx=width/size.x,sy=height/size.y,sz=size.z<1e-5?sx:depth/size.z
  for(const mesh of meshes){
    const p=mesh.geometry.attributes.position
    for(let k=0;k<p.count;k++)p.setXYZ(k,(p.getX(k)-center.x)*sx,top+(p.getY(k)-bounds.max.y)*sy,(p.getZ(k)-center.z)*sz+z)
  }
}

const a=vec(),b=vec(),c=vec(),normal=vec(),tangent=vec(),binormal=vec(),q=vec(),r=vec()
function frame(p,n,ids,f){
  const i=3*ids[0],j=3*ids[1],k=3*ids[2]
  a.fromArray(p,i);b.fromArray(p,j);c.fromArray(p,k)
  normal.fromArray(n,i).multiplyScalar(f[0]).addScaledVector(q.fromArray(n,j),f[1]).addScaledVector(q.fromArray(n,k),f[2]).normalize()
  tangent.subVectors(b,a)
  tangent.addScaledVector(normal,-normal.dot(tangent)).normalize()
  if(tangent.lengthSq()<.001)tangent.subVectors(c,a).normalize()
  binormal.crossVectors(normal,tangent).normalize()
  return r.copy(a).multiplyScalar(f[0]).addScaledVector(b,f[1]).addScaledVector(c,f[2])
}
function fitGeometry(body,geo,search,anchorNormals,auto){
  const p=geo.attributes.position,n=p.count
  for(const [key,data] of [['skinIndex',new Uint16Array(4*n)],['skinWeight',new Float32Array(4*n)]])
    geo.setAttribute(key,new T.BufferAttribute(data,4))
  const samples=[],v=vec()
  for(let i=0;i<n;i++){
    v.fromBufferAttribute(p,i)
    if(!Number.isFinite(v.x+v.y+v.z))throw Error('Garment contains non-finite coordinates.')
    const {ids,coeff,near}=search(v)
    weights(body,geo.attributes,i,ids,coeff)
    frame(body.anchor,anchorNormals,ids,coeff)
    v.sub(near)
    samples.push({ids,coeff,x:v.dot(tangent),y:v.dot(binormal),z:auto?max(.004,v.dot(normal)):v.dot(normal)})
  }
  function fit(m,ease){
    const scale=m.stature/174
    for(let i=0;i<n;i++){
      const s=samples[i],o=frame(m.positions,m.normals,s.ids,s.coeff)
      o.addScaledVector(tangent,s.x*scale).addScaledVector(binormal,s.y*scale).addScaledVector(normal,(s.z+ease)*scale)
      p.setXYZ(i,o.x,o.y,o.z)
    }
    p.needsUpdate=true
    geo.computeVertexNormals()
    geo.computeBoundingBox();geo.computeBoundingSphere()
  }
  return {fit,samples}
}

export async function loadGarment(body,bytes,{slot='outer',fit='auto'}={}){
  if(!['outer','bottom','head'].includes(slot))throw Error('Choose an outer, bottom or head garment slot.')
  if(!['auto','anchor'].includes(fit))throw Error('Choose auto or anchor fitting.')
  const scene=await readLocalGLB(bytes),group=new T.Group(),pieces=[]
  group.name='Imported '+slot
  group.userData.ultrahumanGarment={id:'import:'+slot,type:'import',name:group.name}
  const dispose=()=>{for(const piece of pieces)release(piece.mesh);group.clear();group.removeFromParent()}
  try{
    scene.traverse(node=>{
      if(!node.isMesh||!node.geometry?.attributes.position?.count)return
      if(node.isInstancedMesh)throw Error('Convert garment instances to mesh geometry before export.')
      const geo=node.geometry.clone()
      const p=new T.BufferAttribute(new Float32Array(3*geo.attributes.position.count),3)
      // Incoming quantized or interleaved positions cannot safely store metre
      // coordinates. The fitted mesh always has its own floating-point stream.
      geo.setAttribute('position',p)
      geo.deleteAttribute('normal')
      if(node.matrixWorld.determinant()<0){
        // Baking a mirrored transform reverses winding. Reverse each triangle
        // with it so the outside of a single-sided material remains visible.
        const index=geo.index?.array.slice()||Uint32Array.from({length:p.count},(_,i)=>i)
        for(let j=0;j<index.length;j+=3){
          const v=index[j+1]
          index[j+1]=index[j+2];index[j+2]=v
        }
        geo.setIndex(new T.BufferAttribute(index,1))
      }
      const v=vec()
      if(node.isSkinnedMesh)node.skeleton.update()
      for(let i=0;i<p.count;i++){
        node.getVertexPosition(i,v).applyMatrix4(node.matrixWorld)
        p.setXYZ(i,v.x,v.y,v.z)
      }
      geo.morphAttributes={}
      geo.deleteAttribute('tangent')
      // Never mix extra weight sets from the source rig with the fitted palette.
      for(const key of Object.keys(geo.attributes))if(/^(joints|weights)_\d+$/i.test(key))geo.deleteAttribute(key)
      const mats=(Array.isArray(node.material)?node.material:[node.material]).map(m=>m.clone())
      const mesh=draw(node.name||'Garment panel',geo,mats.length===1?mats[0]:mats)
      pieces.push({mesh,mats,original:mats.map(m=>m.color?.clone())})
      group.add(mesh)
    })
    if(!pieces.length)throw Error('No triangle meshes found in this GLB.')
    if(fit==='auto')align(group.children,slot)
    const search=searchSurface(body,slot),n=normals(body.anchor,body.triangles)
    let vertices=0
    for(const item of pieces){
      vertices+=item.mesh.geometry.attributes.position.count
      const {fit:apply,samples}=fitGeometry(body,item.mesh.geometry,search,n,fit==='auto')
      item.fit=apply
      item.mesh.fitSamples=samples
    }
    function update(m,look){
      const amount=slot==='outer'?look.outerFit:slot==='bottom'?look.bottomFit:0
      const ease=(clamp(.5+(amount||0)*.005)-.5)*.025
      for(const p of pieces){
        p.fit(m,ease)
        p.mats.forEach((mat,i)=>{
          mat.wireframe=look.shade==='wire'
          if(mat.color)mat.color.copy(p.original[i])
          if(mat.color&&(look.shade==='clay'||look.shade==='rig'))mat.color.set('#c6c1bd')
        })
      }
      return group
    }
    return {group,update,dispose,info:{slot,fit,meshes:pieces.length,vertices,name:pieces[0].mesh.name}}
  }catch(error){
    dispose()
    throw error
  }finally{
    scene.traverse(node=>{
      if(!node.isMesh)return
      node.geometry.dispose()
      for(const mat of Array.isArray(node.material)?node.material:[node.material])mat.dispose()
    })
  }
}
