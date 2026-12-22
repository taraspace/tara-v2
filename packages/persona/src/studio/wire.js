import * as T from 'three'
export function createWire(body,mesh){
  const {quads,baseIndex,indices}=body
  const edges=[]
  const n=quads?4:3,source=quads||indices
  for(let i=0;i<source.length;i+=n)for(let j=0;j<n;j++){
    let a=source[i+j],b=source[i+(j+1)%n]
    if(quads){a=baseIndex[a];b=baseIndex[b]}
    if(a<b)edges.push(a,b)
  }
  const geometry=new T.BufferGeometry()
  geometry.setIndex(new T.BufferAttribute(Uint32Array.from(edges),1))
  const mat=new T.LineBasicMaterial({color:0x26223f,transparent:true,opacity:.6,depthWrite:false})
  const lines=new T.LineSegments(geometry,mat)
  lines.frustumCulled=false;lines.name='Topology guides';lines.renderOrder=3;lines.visible=false
  let refined,layout,split,seams
  function update(visible,settings){
    lines.visible=visible
    mesh.material.polygonOffset=visible
    mesh.material.polygonOffsetFactor=1;mesh.material.polygonOffsetUnits=1.5
    if(!visible)return
    mat.color.set(settings?.color??0x26223f)
    mat.opacity=(settings?.opacity??60)*.01
    mat.depthTest=settings?.xray!==true
    const position=mesh.geometry.attributes.position,data=mesh.geometry.userData.contactLayout
    if(!data){
      // The material view can split a vertex at UV seams. The same
      // geometric edge then uses different position-buffer indices.
      const map=mesh.geometry.userData.toWelded
      if(map&&map!==seams){
        const first=new Uint32Array(map.length)
        for(let i=map.length-1;i>=0;i--)first[map[i]]=i
        split?.dispose()
        split=new T.BufferGeometry()
        split.setIndex(new T.BufferAttribute(Uint32Array.from(edges,i=>first[i]),1))
        seams=map
      }
      lines.geometry=map?split:geometry
      lines.geometry.setAttribute('position',position)
      return
    }
    if(data!==layout){
      const count=data.index.length*2
      if(!refined||count>refined.index.count){
        refined?.dispose()
        refined=new T.BufferGeometry()
        refined.setIndex(new T.BufferAttribute(new Uint32Array(Math.ceil(count/98304)*98304),1))
      }
      const out=refined.index.array,tri=data.index
      let k=0
      for(let i=0;i<tri.length;i+=3){
        const a=tri[i],b=tri[i+1],c=tri[i+2]
        if(a<b){out[k++]=a;out[k++]=b}
        if(b<c){out[k++]=b;out[k++]=c}
        if(c<a){out[k++]=c;out[k++]=a}
      }
      refined.setDrawRange(0,k);refined.index.needsUpdate=true;layout=data
    }
    refined.setAttribute('position',position)
    lines.geometry=refined
  }
  function dispose(){lines.removeFromParent();refined?.dispose();split?.dispose();geometry.dispose();mat.dispose()}
  return {lines,update,dispose}
}
