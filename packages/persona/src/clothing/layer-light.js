import {Box3,BufferAttribute,DynamicDrawUsage,Vector3} from 'three'
import {normals as vertexNormals} from '../math/mesh.js'
import {nightPresets} from '../content/night.js'

// Order by construction, not by draw order. The skirt shades the upper leg,
// for instance, even when transparent hosiery is drawn last. The lengths are
// the approximate radius (metres) of the nearby diffuse source seen at an
// edge. A fine chain casts a much smaller contact shadow than a wool welt.
const slots=new Map(nightPresets.map(({type,slot})=>[type,slot]))
slots.set('stocking','stocking')
const receivers={
  coat:{top:.022,dress:.023,base:.020,bottom:.02},
  top:{base:.015,bottom:.018},
  dress:{base:.012,stocking:.042},
  bottom:{stocking:.032},
  feet:{stocking:.011},
  belt:{bottom:.009},
  neck:{base:.006,top:.006,dress:.006}
}

// Match the shader variant a new garment will use on its first frame.
export function receivesLayerLight(type,items){
  const slot=slots.get(type)
  return items.some(item=>item.visible&&receivers[slots.get(item.type)]?.[slot])
}

const {sqrt,floor,ceil}=Math

// Project the posed cloth area into a small volume covering only the overlap.
// Trilinear weights on *both* writes and reads keep edges moving continuously.
// Area weighting makes a dense seam no darker than a coarse panel of the same
// size. The supplied origins are in figure space, independent of camera and
// the saved body. No skin, material or vertex data are written to the project.
function deposit(grid,n,stride,x,y,z,a){
  const i=floor(x),j=floor(y),k=floor(z)
  const at=i+n*j+stride*k
  x-=i;y-=j;z-=k
  const l=a*(1-x),r=a*x,p=(1-y)*(1-z),q=y*(1-z),s=(1-y)*z,t=y*z
  grid[at]+=l*p;grid[at+1]+=r*p
  grid[at+n]+=l*q;grid[at+n+1]+=r*q
  grid[at+stride]+=l*s;grid[at+stride+1]+=r*s
  grid[at+stride+n]+=l*t;grid[at+stride+n+1]+=r*t
}

function sample(grid,n,stride,x,y,z){
  const i=floor(x),j=floor(y),k=floor(z)
  const at=i+n*j+stride*k,b=at+stride
  x-=i;y-=j;z-=k
  const l=1-x
  const a=(grid[at]*l+grid[at+1]*x)*(1-y)+(grid[at+n]*l+grid[at+n+1]*x)*y
  const c=(grid[b]*l+grid[b+1]*x)*(1-y)+(grid[b+n]*l+grid[b+n+1]*x)*y
  return a+(c-a)*z
}

// Scatter one shell into the common light field. The receiver samples a cone
// in its outward hemisphere. An item pressed against a belt therefore darkens
// under the belt, not on the other side of the wearer.
function scatter(src,dst,out,radius,scratch,offset=1,stepOut=2){
  const bounds=layer=>layer.box??=new Box3().setFromArray(layer.points).translate(layer.shift)
  const box=bounds(dst).clone().expandByScalar(radius*3).intersect(bounds(src))
  if(box.isEmpty())return
  const span=box.getSize(new Vector3())
  if(!Number.isFinite(span.lengthSq()))return
  // The extra border is empty so the interpolation kernel falls off at hems.
  let step=radius
  const cells=d=>ceil(d/step)+10
  while(cells(span.x)*cells(span.y)*cells(span.z)>400000)step*=1.5
  const n=cells(span.x),m=cells(span.y),h=cells(span.z),stride=n*m
  const length=stride*h
  if(scratch.length<length)scratch=new Float32Array(length)
  else scratch.fill(0,0,length)
  const {indices:ids,points:p,groups}=src,scale=1/step
  const origin=box.min.clone().addScalar(-4*step)
  const start=src.shift.clone().sub(origin).multiplyScalar(scale)
  for(const {start:first,count,materialIndex} of groups){
    const opacity=src.opacity[materialIndex]
    if(!(opacity>.01))continue
    const factor=opacity*.5*scale*scale
    for(let i=first;i<first+count;i+=3){
      const a=ids[i]*3,b=ids[i+1]*3,c=ids[i+2]*3
      const x=start.x+(p[a]+p[b]+p[c])*(scale/3)
      if(x<2||x>=n-3)continue
      const y=start.y+(p[a+1]+p[b+1]+p[c+1])*(scale/3)
      if(y<2||y>=m-3)continue
      const z=start.z+(p[a+2]+p[b+2]+p[c+2])*(scale/3)
      if(z<2||z>=h-3)continue
      const ux=p[b]-p[a],uy=p[b+1]-p[a+1],uz=p[b+2]-p[a+2]
      const vx=p[c]-p[a],vy=p[c+1]-p[a+1],vz=p[c+2]-p[a+2]
      const X=uy*vz-uz*vy,Y=uz*vx-ux*vz,Z=ux*vy-uy*vx
      const area=factor*sqrt(X*X+Y*Y+Z*Z)
      deposit(scratch,n,stride,x,y,z,area)
    }
  }
  // A separable tent blur approximates the solid angle of a nearby sheet.
  for(const offset of [1,n,stride]){
    let prev=0
    for(let line=0;line<length;line+=offset===1?n:offset===n?stride:length){
      const end=line+(offset===1?n:offset===n?stride:length)
      for(let k=0;k<offset;k++){
        prev=0
        for(let i=line+k;i<end-offset;i+=offset){
          const old=scratch[i]
          scratch[i]=.25*(prev+2*old+scratch[i+offset])
          prev=old
        }
      }
    }
  }
  const {points,normals}=dst
  start.copy(dst.shift).sub(origin).multiplyScalar(scale)
  for(let i=0,j=offset;i<points.length;i+=3,j+=stepOut){
    const x=start.x+points[i]*scale
    if(x<2||x>=n-3)continue
    const y=start.y+points[i+1]*scale
    if(y<2||y>=m-3)continue
    const z=start.z+points[i+2]*scale
    if(z<2||z>=h-3)continue
    const dx=normals[i],dy=normals[i+1],dz=normals[i+2]
    const near=sample(scratch,n,stride,x+.45*dx,y+.45*dy,z+.45*dz)
    const far=sample(scratch,n,stride,x+1.65*dx,y+1.65*dy,z+1.65*dz)
    const coverage=near+.52*far
    out[j]=1-(1-out[j])/(1+3.8*coverage)
  }
  return scratch
}


function signature(layers){
  return layers.map(l=>[l.type,l.count,l.receive,...l.shift,...l.opacity].join('/')).join('|')
}
function occluders(layers,dst){
  return dst.receive?layers.filter(s=>receivers[s.slot]?.[dst.slot]):[]
}

// Calculate soft inter-layer occlusion once per motion key in the decoder.
// It is derived after loading a take, independent of simulation and saved
// positions. The weak cache neither mutates nor retains evicted samples.
export function layerLightTrack(items,meshes){
  if(!items||items.length<2)return
  const layers=[]
  for(const [j,desc] of meshes.entries()){
    const item=items.find(i=>i.id===desc.id)
    const type=item?.type,slot=slots.get(type)
    if(!slot)continue
    const opacity=desc.regions.map(k=>(item.regions[k]??item.regions.whole).material.opacity)
    layers.push({j,type,slot,shift:new Vector3(),opacity,receive:!!desc.attributes.occlusion,
      indices:desc.index,groups:desc.groups,count:desc.count})
  }
  let size=0
  for(const dst of layers){
    dst.sources=occluders(layers,dst)
    dst.offset=size
    if(dst.sources.length)size+=dst.count
  }
  if(!size)return
  const byFrame=new WeakMap(),amount=new Float32Array(size)
  let scratch=new Float32Array(0)
  function read(sample){
    const hit=byFrame.get(sample)
    if(hit)return hit
    for(const l of layers){
      l.points=sample.positions[l.j+6]
      l.box=undefined
    }
    amount.fill(0)
    for(const dst of layers)if(dst.sources.length){
      dst.normals=vertexNormals(dst.points,dst.indices,dst.normals)
      for(const src of dst.sources){
        const radius=receivers[src.slot][dst.slot]
        scratch=scatter(src,dst,amount,radius,scratch,dst.offset,1)??scratch
      }
    }
    const bytes=new Uint8Array(size)
    for(let i=0;i<size;i++)bytes[i]=Math.round(amount[i]*255)
    byFrame.set(sample,bytes)
    return bytes
  }
  return {size,key:signature(layers),read}
}

function contactAttribute(mesh){
  const g=mesh.geometry,attr=g.attributes
  if(attr.layerContact?.count!==attr.position.count){
    // Replace the scalar only in the draw shader. Hosiery can already
    // occupy all 16 vertex attribute locations on a WebGL2 device.
    const values=new Float32Array(attr.position.count*2)
    g.setAttribute('layerContact',new BufferAttribute(values,2).setUsage(DynamicDrawUsage))
  }
  for(const m of mesh.material)if(!m.defines.CLOTH_LAYER_CONTACT){
    m.defines.CLOTH_LAYER_CONTACT=1
    m.needsUpdate=true
  }
  return attr.layerContact
}

export function createLayerLight(){
  const cache=new WeakMap()
  let scratch=new Float32Array(0)
  return function update(parts,preview){
    const layers=[]
    for(const {type,mesh,shift=new Vector3()} of parts){
      const slot=slots.get(type)
      if(!slot||!mesh?.isMesh||!mesh.visible||!Array.isArray(mesh.material))continue
      const {attributes:a,index,groups}=mesh.geometry
      if(!a.position||!a.normal||!index)continue
      const opacity=mesh.material.map(m=>m.visible?m.opacity:0)
      const stamp=[mesh.geometry.id,a.position.version,a.normal.version,index.version,...shift,...opacity].join('/')
      let layer=cache.get(mesh)
      if(layer?.stamp!==stamp||layer.points!==a.position.array||layer.indices!==index.array||
          layer.normalAttribute!==a.normal||layer.type!==type){
        layer={slot,type,mesh,stamp,shift:shift.clone(),opacity,receive:!!a.occlusion,groups,
          points:a.position.array,indices:index.array,count:a.position.count,normalAttribute:a.normal,
          get normals(){return this.normalAttribute.array}}
        cache.set(mesh,layer)
      }
      layers.push(layer)
    }
    // Material edits and a live grip can replace a layer without changing the
    // saved motion. Use the posed meshes until the actual draw matches again.
    const track=preview?.layerShadow&&preview.layerKey===signature(layers)?preview.layerShadow:null
    let offset=0
    for(const dst of layers){
      const g=dst.mesh.geometry,{occlusion,position}=g.attributes
      if(!occlusion)continue
      const sources=occluders(layers,dst)
      if(!sources.length&&!g.attributes.layerContact)continue
      const contact=contactAttribute(dst.mesh)
      const base=offset
      if(sources.length)offset+=position.count
      const key=[!!track,occlusion.version,...sources.map(s=>s.stamp)].join('|')
      if(key===dst.key&&contact===dst.contact&&occlusion===dst.occlusion)continue
      dst.key=key
      dst.contact=contact
      dst.occlusion=occlusion
      const values=contact.array
      for(let i=0;i<position.count;i++){
        values[2*i]=occlusion.array[i]
        values[2*i+1]=track&&sources.length?track[base+i]/255:0
      }
      if(!track)for(const src of sources){
        scratch=scatter(src,dst,values,receivers[src.slot][dst.slot],scratch)??scratch
      }
      contact.needsUpdate=true
    }
  }
}
