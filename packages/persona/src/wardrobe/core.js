import * as T from 'three'
import {normals} from '../math/mesh.js'

export const {sin,cos,min,max,abs,sqrt,exp,atan2,PI}=Math
export const tau=PI*2
export const clamp=x=>min(1,max(0,x))
export const smooth=(a,b,x)=>{const t=clamp((x-a)/(b-a));return t*t*(3-2*t)}
export const bell=x=>exp(-x*x)
export const mix=(a,b,t)=>a+(b-a)*t
export const vec=()=>new T.Vector3()
export const point=(p,i)=>vec().fromArray(p,3*i)
export function createGeometry(count,index){
  const g=new T.BufferGeometry()
  for(const [name,n] of [['position',3],['normal',3],['color',3],['uv',2],['skinIndex',4],['skinWeight',4]]){
    const a=name==='skinIndex'?new Uint16Array(count*n):new Float32Array(count*n)
    g.setAttribute(name,new T.BufferAttribute(a,n).setUsage(T.DynamicDrawUsage))
  }
  g.setIndex(index)
  return g
}
export function grid(width,height,reverse=false){
  const index=[]
  for(let j=0;j<height-1;j++)for(let i=0;i<width-1;i++){
    const a=j*width+i,b=a+width
    if(reverse)index.push(a,a+1,b,a+1,b+1,b)
    else index.push(a,b,a+1,a+1,b,b+1)
  }
  return createGeometry(width*height,index)
}
const v=vec()
export function finish(g,width=0){
  const {position,normal}=g.attributes
  normals(position.array,g.index.array,normal.array)
  if(width)for(let a=0;a<position.count;a+=width){
    const b=a+width-1
    v.set(normal.getX(a)+normal.getX(b),normal.getY(a)+normal.getY(b),normal.getZ(a)+normal.getZ(b)).normalize()
    normal.setXYZ(a,v.x,v.y,v.z);normal.setXYZ(b,v.x,v.y,v.z)
  }
  for(const attr of Object.values(g.attributes))attr.needsUpdate=true
  g.computeBoundingBox();g.computeBoundingSphere()
}
export function texture(data,width,height,name,color=true){
  const tex=new T.DataTexture(data,width,height)
  tex.name=name
  if(color)tex.colorSpace=T.SRGBColorSpace
  tex.wrapS=tex.wrapT=T.RepeatWrapping
  tex.minFilter=T.LinearMipmapLinearFilter
  tex.magFilter=T.LinearFilter
  tex.anisotropy=4
  tex.generateMipmaps=true
  tex.needsUpdate=true
  return tex
}
function woven(){
  const n=128,data=new Uint8Array(4*n*n)
  for(let j=0;j<n;j++)for(let i=0;i<n;i++){
    const k=4*(j*n+i),t=((j>>2)+(i>>2))%4<2
    const x=sin(i*tau/4+.28*cos(tau*j/16))*(t?.53:.19)
    const y=sin(j*tau/4+.28*cos(tau*i/16))*(t?.19:.53)
    data[k]=128+x*120;data[k+1]=128+y*120;data[k+2]=128+127*sqrt(1-x*x-y*y);data[k+3]=255
  }
  return texture(data,n,n,'Fine warp and weft',false)
}
export function textile(name,repeatX,repeatY,satin=false){
  const normalMap=woven()
  normalMap.repeat.set(repeatX,repeatY)
  return new T.MeshPhysicalMaterial({
    name,vertexColors:true,side:T.DoubleSide,roughness:satin?.54:.77,metalness:0,
    sheen:satin?.39:.19,sheenRoughness:satin?.52:.78,sheenColor:new T.Color('#888695'),
    normalMap,normalScale:new T.Vector2(.27,.27)
  })
}
export function mode(mat,shade){
  mat.wireframe=shade==='wire'
  mat.normalScale?.setScalar(!shade||shade==='studio'?.27:0)
}
const ivory=new T.Color('#bcb5ae'),ink=new T.Color('#898790')
export function colors(look,slot){
  const mode=look.shade||'studio'
  const main=slot==='head'?look.scarfColor:slot==='outer'?look.top:look.shorts
  const base=mode==='studio'?new T.Color(main||'#363440'):mode==='wire'?ink:ivory
  const trim=mode==='studio'?new T.Color(look.trim||'#c3b6a5'):base
  return {base,trim}
}
export function tint(attr,i,base,trim,t,value=1){
  attr.setXYZ(i,clamp(mix(base.r,trim.r,t)*value),clamp(mix(base.g,trim.g,t)*value),clamp(mix(base.b,trim.b,t)*value))
}
export function draw(name,g,mat){
  const mesh=new T.Mesh(g,mat)
  mesh.name=name
  mesh.castShadow=mesh.receiveShadow=true
  return mesh
}
export function release(mesh,material=true){
  mesh.removeFromParent()
  mesh.geometry.dispose()
  if(material)for(const m of Array.isArray(mesh.material)?mesh.material:[mesh.material]){
    for(const t of Object.values(m))if(t?.isTexture)t.dispose()
    m.dispose()
  }
}
// The body exposes both split UV vertices and welded vertices. Clothing
// follows the latter, merging its corner weights before retaining the strongest four.
export function weights(body,attributes,i,ids,factors){
  const merged=new Map()
  for(let k=0;k<ids.length;k++)if(factors[k]>0){
    for(let l=body.offsets[ids[k]];l<body.offsets[ids[k]+1];l++){
      const id=body.jointIds[l]
      merged.set(id,(merged.get(id)||0)+body.weights[l]*factors[k])
    }
  }
  const best=[...merged].sort((a,b)=>b[1]-a[1]).slice(0,4)
  while(best.length<4)best.push([0,0])
  const sum=best.reduce((s,v)=>s+v[1],0)||1
  for(let k=0;k<4;k++){
    attributes.skinIndex.array[4*i+k]=best[k][0]
    attributes.skinWeight.array[4*i+k]=best[k][1]/sum
  }
}
