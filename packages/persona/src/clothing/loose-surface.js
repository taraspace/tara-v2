import {layerTree} from './cloth-contact.js'

const surfaces=new WeakMap()

// Make independent shading normals on opposite sides of a fold. Union
// triangle corners around each vertex through their non-crease edges only.
// The resulting copies share positions and UVs but never solver state.
function splitFolds(triangles,count,creases,mid){
  const copies=[]
  if(!creases?.length)return {indices:triangles,copies}
  const key=(a,b)=>Math.min(a,b)*count+Math.max(a,b)
  const cuts=new Set()
  for(const [a,b] of creases){
    const h=mid(a,b)
    if(h==null)continue
    cuts.add(key(a,h));cuts.add(key(h,b))
  }
  const parent=Uint32Array.from(triangles,(_,i)=>i)
  function root(i){
    while(parent[i]!==i)i=parent[i]=parent[parent[i]]
    return i
  }
  const edge=new Map()
  for(let k=0;k<triangles.length;k+=3){
    for(let j=0;j<3;j++){
      const i=k+j,h=k+(j+1)%3
      const a=triangles[i],b=triangles[h],id=key(a,b)
      if(cuts.has(id))continue
      const first=a<b?i:h,second=a<b?h:i
      const other=edge.get(id)
      if(other){
        parent[root(first)]=root(other[0])
        parent[root(second)]=root(other[1])
        edge.delete(id)
      }else edge.set(id,[first,second])
    }
  }
  const used=new Uint8Array(count),corner=new Int32Array(triangles.length).fill(-1)
  const indices=new Uint32Array(triangles.length)
  for(let i=0;i<indices.length;i++){
    const a=triangles[i],r=root(i)
    if(corner[r]<0){
      corner[r]=used[a]?count+copies.length:a
      if(used[a])copies.push(a)
      used[a]=1
    }
    indices[i]=corner[r]
  }
  return {indices,copies}
}

// The simulation mesh is intentionally coarser than skin. A long edge can
// connect two nonpenetrating samples through a convex body. Refine the
// display surface once and limit the added sample against the same collider.
// Never feed these extra vertices back into the sewing or damage model.
export function displayMesh(cloth,pattern){
  const {indices,positions}=cloth
  const base=positions.length/3,edges=[],ids=new Map()
  const refined=new Uint32Array(indices.length*4)
  function mid(i,j){
    const key=Math.min(i,j)*base+Math.max(i,j)
    if(ids.has(key))return ids.get(key)
    const id=base+edges.length/2
    edges.push(i,j);ids.set(key,id)
    return id
  }
  for(let k=0;k<indices.length;k+=3){
    const a=indices[k],b=indices[k+1],c=indices[k+2]
    const ab=mid(a,b),bc=mid(b,c),ca=mid(c,a)
    refined.set([a,ab,ca,b,bc,ab,c,ca,bc,ab,bc,ca],4*k)
  }
  const shared=base+edges.length/2
  const folds=splitFolds(refined,shared,pattern.creases,(i,j)=>ids.get(Math.min(i,j)*base+Math.max(i,j)))
  const count=shared+folds.copies.length
  const rendered=new Float32Array(3*count)
  const output=rendered.subarray(0,3*shared)
  function expand(out,n){
    for(let i=0,k=shared*n;i<folds.copies.length;i++){
      const a=folds.copies[i]*n
      for(let j=0;j<n;j++)out[k++]=out[a+j]
    }
  }
  function sample(src,n,out=new Float32Array(n*count)){
    out.set(src)
    for(let i=0,k=base*n;i<edges.length;i+=2){
      const a=edges[i]*n,b=edges[i+1]*n
      for(let j=0;j<n;j++)out[k++]=(src[a+j]+src[b+j])*.5
    }
    if(out!==output)expand(out,n)
    return out
  }
  const uv=sample(pattern.uv,2)
  const attrs={position:rendered,normal:new Float32Array(rendered.length)}
  // Keep the waist binding parallel to the cut even with a scalloped hem.
  if(pattern.pleats){
    const depth=Float32Array.from({length:base},(_,i)=>Math.abs(pattern.rest2d[2*i+1]))
    attrs.edgeDistance=sample(depth,1)
  }
  for(const key of ['strain','damage','contact'])attrs[key]=new Float32Array(count)

  const shell={positions:output,indices:refined}
  const layerNormals=new Float32Array(output.length)
  let cached,dirty
  function collisionTree(){
    if(!cached)cached=layerTree(shell)
    else if(dirty)cached.refit()
    dirty=false
    return cached
  }
  function sync(tree,layers=[]){
    dirty=true
    sample(positions,3,output)
    for(const key of ['strain','damage','contact'])sample(cloth[key],1,attrs[key])
    if(tree)clearBody(tree)
    clearInnerLayers(layers,output,cloth.thickness,refined,layerNormals)
    expand(rendered,3)
  }
  function clearBody(tree){
    for(let i=0,k=3*base;i<edges.length;i+=2,k+=3){
      const a=edges[i]*3,b=edges[i+1]*3
      const x=positions[a]-positions[b],y=positions[a+1]-positions[b+1],z=positions[a+2]-positions[b+2]
      const chord=Math.min(.005,(x*x+y*y+z*z)*1.1)
      const margin=cloth.thickness+chord
      if(!tree.closest(output[k],output[k+1],output[k+2],Math.max(.015,margin)))continue
      const {dx,dy,dz,nx,ny,nz}=tree
      const gap=dx*nx+dy*ny+dz*nz
      if(gap>=margin)continue
      const depth=margin-gap
      output[k]+=depth*nx
      output[k+1]+=depth*ny
      output[k+2]+=depth*nz
    }
  }
  const grain=pattern.grain?sample(pattern.grain,3):null
  const surface={attrs,uv,grain,indices:folds.indices,topology:refined,sync,collisionTree}
  surfaces.set(cloth,surface)
  return surface
}

// Check against the layer that will be drawn, including the extra curvature
// between its particles. A loose hem has a finite edge. Never project points
// that only cross its plane outside the garment.
function clearInnerLayers(layers,positions,thickness,indices,near){
  for(const layer of layers){
    const surface=surfaces.get(layer)
    if(!surface||!layer.outward)continue
    const tree=surface.collisionTree()
    // Two faceted surfaces need room for folds between samples.
    const margin=Math.max(.002,layer.thickness+thickness)+.0015
    near.fill(0)
    for(let k=0;k<positions.length;k+=3){
      for(let pass=0;pass<3;pass++){
        if(!tree.closest(positions[k],positions[k+1],positions[k+2],.04))break
        const {nx,ny,nz,dx,dy,dz}=tree
        const gap=nx*dx+ny*dy+nz*dz
        const lateral=dx*dx+dy*dy+dz*dz-gap*gap
        if(lateral>margin*margin||gap>margin+.006)break
        near[k]=nx;near[k+1]=ny;near[k+2]=nz
        if(gap>margin-.00001)break
        const depth=margin-gap
        positions[k]+=nx*depth
        positions[k+1]+=ny*depth
        positions[k+2]+=nz*depth
      }
    }
    clearCreases(tree,positions,indices,near)
  }
}

// A triangle can straddle a sharp fold even when all three points clear it.
// Only probe centroids where the nearby inner normals diverge significantly.
function clearCreases(tree,p,indices,near){
  for(let i=0;i<indices.length;i+=3){
    const a=3*indices[i],b=3*indices[i+1],c=3*indices[i+2]
    const x=near[a]+near[b]+near[c]
    const y=near[a+1]+near[b+1]+near[c+1]
    const z=near[a+2]+near[b+2]+near[c+2]
    const length2=x*x+y*y+z*z
    if(length2<.5||length2>8.5)continue
    if(!tree.closest((p[a]+p[b]+p[c])/3,(p[a+1]+p[b+1]+p[c+1])/3,(p[a+2]+p[b+2]+p[c+2])/3,.004))continue
    const {dx,dy,dz,nx,ny,nz}=tree
    const gap=nx*dx+ny*dy+nz*dz
    const along=x*nx+y*ny+z*nz
    if(gap>=.0006||along<=.5)continue
    const amount=Math.min(.0015,(.0006-gap)/along)
    for(const k of [a,b,c]){
      p[k]+=amount*x
      p[k+1]+=amount*y
      p[k+2]+=amount*z
    }
  }
}

