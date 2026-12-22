// Pressure patches use two subdivision passes, the toe preview one.
// The fitted vertices remain a prefix so rig and control IDs stay stable.
import {normals} from '../math/mesh.js'

const pairKey=(a,b)=>a<b?a*4294967296+b:b*4294967296+a

// Each triangle sees the same decision on its shared edge. At the perimeter,
// exactly two marked corners give one split and two conforming triangles.
function subdivide(triangles,mask,levels){
  const count=mask.length,parents=[],edges=new Map()
  const out=new Uint32Array(triangles.length),tail=[]
  const active=i=>i>=count||mask[i]
  function mid(a,b){
    const key=pairKey(a,b)
    let i=edges.get(key)
    if(i===undefined){
      i=count+parents.length/2
      parents.push(a,b);edges.set(key,i)
    }
    return i
  }
  for(let k=0;k<triangles.length;k+=3){
    const a=triangles[k],b=triangles[k+1],c=triangles[k+2]
    if(!mask[a]&&!mask[b]&&!mask[c]){
      out[k]=a;out[k+1]=b;out[k+2]=c;continue
    }
    let first=true
    function emit(a,b,c){
      if(first){out[k]=a;out[k+1]=b;out[k+2]=c;first=false}
      else tail.push(a,b,c)
    }
    function split(a,b,c,n){
      if(!n)return emit(a,b,c)
      const x=active(a),y=active(b),z=active(c)
      if(x&&y&&z){
        const d=mid(a,b),e=mid(b,c),f=mid(c,a)
        split(a,d,f,n-1);split(d,b,e,n-1);split(f,e,c,n-1);split(d,e,f,n-1)
      }else if(x&&y||y&&z||z&&x){
        if(!x)[a,b,c]=[b,c,a]
        else if(!y)[a,b,c]=[c,a,b]
        const d=mid(a,b)
        split(a,d,c,n-1);split(d,b,c,n-1)
      }else emit(a,b,c)
    }
    split(a,b,c,levels)
  }
  const index=new Uint32Array(out.length+tail.length)
  index.set(out);index.set(tail,out.length)
  return {index,parents:Uint32Array.from(parents)}
}

export function createPatch(body,levels=2){
  if(levels!==1&&levels!==2)throw new RangeError('Expected one or two subdivision levels')
  const n=body.anchor.length/3
  let last
  return function patch(mask){
    if(last){
      let i=0
      while(i<n&&last.mask[i]===mask[i])i++
      if(i===n)return last
    }
    // UV subdivision can be requested much later. Its topology must use
    // the same mask, even after the caller reuses its scratch buffer.
    mask=mask.slice()
    const {index:triangles,parents}=subdivide(body.triangles,mask,levels)
    const count=n+parents.length/2
    // Only UVs need an independent value on either side of a seam.
    // Both copies share the exact same displaced point and normal.
    let mapped
    function uvLayout(){
      if(mapped)return mapped
      const source=body.baseIndex
      const uv=subdivide(body.indices,Uint8Array.from(source,i=>mask[i]),levels)
      const weld=new Uint32Array(source.length+uv.parents.length/2)
      weld.set(source)
      for(let i=0;i<uv.index.length;i++)weld[uv.index[i]]=triangles[i]
      return mapped={...uv,weld,base:source.length}
    }
    return last={mask,triangles,parents,base:n,count,uvLayout,
      positions:new Float32Array(3*count),normals:new Float32Array(3*count),
      weights:new Float32Array(count),original:body.triangles,
      index:triangles}
  }
}

// Phong edge reconstruction. Project the midpoint onto each endpoint
// tangent plane, then blend halfway back toward the chord. Fade the extra
// curvature to zero outside contact before changing the local topology.
export function reconstruct(patch,p,norm,fade){
  const {positions:v,normals:g,base,parents}=patch
  v.set(p);g.set(norm)
  const {weights}=patch
  weights.set(fade)
  for(let j=0,i=base;j<parents.length;j+=2,i++){
    const a=3*parents[j],b=3*parents[j+1],k=3*i
    const w=weights[i]=Math.min(weights[parents[j]],weights[parents[j+1]])
    const x=v[b]-v[a],y=v[b+1]-v[a+1],z=v[b+2]-v[a+2]
    const da=(x*g[a]+y*g[a+1]+z*g[a+2])*w*.125
    const db=(x*g[b]+y*g[b+1]+z*g[b+2])*w*.125
    let len=0
    for(let c=0;c<3;c++){
      v[k+c]=(v[a+c]+v[b+c])*.5+db*g[b+c]-da*g[a+c]
      g[k+c]=g[a+c]+g[b+c]
      len+=g[k+c]*g[k+c]
    }
    len=Math.sqrt(len)||1
    for(let c=0;c<3;c++)g[k+c]/=len
  }
}

// Outside the mask the coarse normal replaces the refined one completely.
// Keep every incident triangle of a masked or new vertex, in its original
// order. Only build this list when a contact layout survives multiple frames.
function normalFaces(patch){
  if(patch.normalFaces)return patch.normalFaces
  const {triangles,base,mask}=patch
  if(!patch.used){patch.used=true;return triangles}
  const faces=new Uint32Array(triangles.length)
  let end=0
  for(let k=0;k<triangles.length;k+=3){
    const a=triangles[k],b=triangles[k+1],c=triangles[k+2]
    if(a<base&&b<base&&c<base&&!mask[a]&&!mask[b]&&!mask[c])continue
    faces[end++]=a;faces[end++]=b;faces[end++]=c
  }
  return patch.normalFaces=faces.subarray(0,end)
}

// The posed body already has normals. A displacement invalidates only its
// vertices and the other corners of their incident faces. Neighbour pairs
// are in triangle winding order (math/mesh.topology), so we can accumulate
// the same area-weighted normals without a full pass over the body.
export function refreshContactNormals(frame,body,mask){
  const {positions:p,normals:out}=frame
  if(!body.topology)return normals(p,body.triangles,out)
  const {offsets,neighbors}=body.topology
  for(let i=0;i<mask.length;i++)if(mask[i]===1){
    for(let j=offsets[i];j<offsets[i+1];j++)if(!mask[neighbors[j]])mask[neighbors[j]]=2
  }
  for(let i=0;i<mask.length;i++)if(mask[i]){
    const k=i*3,x=p[k],y=p[k+1],z=p[k+2]
    out[k]=out[k+1]=out[k+2]=0
    for(let j=offsets[i];j<offsets[i+1];j+=2){
      const a=neighbors[j]*3,b=neighbors[j+1]*3
      const ax=p[a]-x,ay=p[a+1]-y,az=p[a+2]-z
      const bx=p[b]-x,by=p[b+1]-y,bz=p[b+2]-z
      out[k]+=ay*bz-az*by
      out[k+1]+=az*bx-ax*bz
      out[k+2]+=ax*by-ay*bx
    }
    normalize(out,k)
  }
  return out
}

export function finishPatch(patch,frame,body,mask){
  const {positions,normals:shades}=patch
  frame.positions.set(positions.subarray(0,frame.positions.length))
  normals(positions,normalFaces(patch),shades)
  // The coarse side of the transition must retain its original smooth
  // normals. Otherwise a moving patch creates a visible shading boundary.
  const {weights,base,parents,original}=patch
  // Decoded caches have no underlying posed normals to reuse.
  const coarse=mask?refreshContactNormals(frame,body,mask):normals(frame.positions,original,frame.normals)
  for(let i=base,j=0;i<patch.count;i++,j+=2){
    const a=parents[j],b=parents[j+1]
    weights[i]=Math.min(weights[a],weights[b])
    if(weights[i]===1)continue
    const k=i*3,w=weights[i]
    // Use the interpolated parent normal for added points on the border.
    for(let c=0;c<3;c++){
      const x=a<base?coarse[a*3+c]:shades[a*3+c]
      const y=b<base?coarse[b*3+c]:shades[b*3+c]
      shades[k+c]=shades[k+c]*w+.5*(x+y)*(1-w)
    }
    normalize(shades,k)
  }
  for(let i=0,k=0;i<base;i++,k+=3){
    const w=weights[i]
    if(w===1)continue
    for(let c=0;c<3;c++)shades[k+c]=coarse[k+c]*(1-w)+shades[k+c]*w
    if(w>0)normalize(shades,k)
  }
  frame.normals.set(shades.subarray(0,frame.normals.length))
  frame.refinement=patch
}

function normalize(p,k){
  const inv=1/(Math.sqrt(p[k]**2+p[k+1]**2+p[k+2]**2)||1)
  p[k]*=inv;p[k+1]*=inv;p[k+2]*=inv
}
