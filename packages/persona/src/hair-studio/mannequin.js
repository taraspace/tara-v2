import * as T from 'three'

// Shared with the mannequin cameras used by the generation service.
export function mannequin(mat){
  const bust=new T.Group()
  // Horizontal sections in mm, running from the cut chest to the crown.
  const sections=[
    [0,180,105,2],[60,187,107,3],[120,193,100,0],[165,185,89,-6],[193,157,76,-11],
    [217,83,57,-14],[238,52,48,-16],[266,48,48,-18],[300,49,54,-18],
    [312,45,72,-1],[319,44,86,11],[330,52,93,10],[352,62,99,1],[380,70,102,-4],
    [413,74,102,-6],[450,75,99,-7],[481,72,91,-7],[507,61,77,-9],[525,40,52,-9],[534,19,25,-9],[536,0,0,-9]]
  const curve=col=>new T.CatmullRomCurve3(sections.map(s=>new T.Vector3(s[0],s[col],0)) ,false,'catmullrom')
  const rx=curve(1),rz=curve(2),center=curve(3)
  const geo=new T.BufferGeometry()
  const points=[],index=[]
  for(let i=0;i<=152;i++){
    const t=i/152,a=rx.getPoint(t),b=rz.getPoint(t),c=center.getPoint(t)
    for(let j=0;j<96;j++){
      const angle=j*Math.PI/48
      points.push(Math.sin(angle)*a.y,a.x,c.y+Math.cos(angle)*b.y)
      const v=96*i+j,w=96*i+(j+1)%96
      if(i<152)index.push(v,w,v+96,w,w+96,v+96)
    }
  }
  geo.setAttribute('position',new T.Float32BufferAttribute(points,3))
  geo.setIndex(index);geo.computeVertexNormals()
  bust.add(new T.Mesh(geo,mat))
  for(const sign of [-1,1]){
    const ear=new T.Mesh(new T.SphereGeometry(1,40,32),mat)
    ear.position.set(sign*73,397,-5);ear.scale.set(11,29,17);ear.rotation.x=-.16;bust.add(ear)
  }
  return bust
}

// Draw the edited fibers in neutral portrait coordinates. No character pixels
// or camera settings are stored in a library entry.
export function hairThumbnail(renderer,studio,color){
  const view=studio.view
  if(!view?.mesh)throw Error('Show the hairstyle first to create a thumbnail.')
  // A Hybrid preview retains the fitted fibers but releases the full draw
  // buffers. Borrow them only while rendering this neutral portrait.
  const temporary=view.resume()
  try{return portrait(renderer,view,color)}
  finally{if(temporary)view.suspend()}
}

function portrait(renderer,view,color){
  const {mesh}=view
  // A warm, low-chroma surface keeps the wispy fringe legible. The green
  // segmentation pass used during generation has its own material.
  const scene=new T.Scene(),mat=new T.MeshStandardMaterial({color:0xc5bcb0,roughness:.76,side:T.DoubleSide})
  const bust=mannequin(mat)
  bust.scale.setScalar(.001)
  bust.position.set(0,1.19,.01)
  const hair=new T.Mesh(mesh.geometry,mesh.material.clone())
  const u=hair.material.uniforms
  u.tint.value.set(color);u.power.value=1
  if(u.chromaResponse)u.chromaResponse.value.y=1
  u.sun.value.set(-2.45,3.2,3.25)
  // Material.clone shares texture Sources. Never replace the active
  // motion field or retain a copy of the player's contact directory.
  const src=mesh.material.uniforms
  for(const [name,sampler] of Object.entries(u)){
    if(name!=='motion'&&sampler.value?.isTexture)sampler.value=src[name].value
  }
  // The portrait temporarily selects the near atlas during wide playback.
  if(src.orderedSpans)u.orderedSpans=src.orderedSpans
  if(src.spanIndices)u.spanIndices=src.spanIndices
  u.motion.value.source=new T.Source({...u.motion.value.image,data:new Float32Array(u.motion.value.image.data.length)})
  u.offsetMode.value=0
  u.moving.value=false
  if(u.wide)u.wide.value=false
  u.motion.value.needsUpdate=true
  hair.onBeforeRender=()=>{u.viewportHeight.value=384}
  hair.frustumCulled=false
  const light=new T.DirectionalLight(0xfff8ef,2.4)
  light.position.set(-2,4,3)
  scene.background=new T.Color(0xd9d9d5)
  scene.add(bust,hair,light,new T.HemisphereLight(0xffffff,0xbac5d2,1.55))
  const box=new T.Box3().setFromArray(view.fibers.out)
  const top=Math.max(1.74,box.max.y),low=Math.min(1.37,box.min.y)
  const r=Math.max(.223,(top-low)*.57,Math.abs(box.min.x)*1.13,Math.abs(box.max.x)*1.13)
  const y=top-r+.12*r
  const camera=new T.OrthographicCamera(-r,r,r,-r,.1,4)
  camera.position.set(.29,y+.045,1);camera.lookAt(0,y,0)
  const target=new T.WebGLRenderTarget(384,384,{samples:4})
  target.texture.colorSpace=T.SRGBColorSpace
  const prev=renderer.getRenderTarget()
  try{
    renderer.setRenderTarget(target)
    view.withPortraitOrder(camera,u.motion.value.image.data,()=>renderer.render(scene,camera))
    const raw=new Uint8Array(384*384*4)
    renderer.readRenderTargetPixels(target,0,0,384,384,raw)
    const canvas=document.createElement('canvas')
    canvas.width=canvas.height=384
    const g=canvas.getContext('2d'),img=g.createImageData(384,384)
    for(let i=0;i<384;i++)img.data.set(raw.subarray(i*1536,(i+1)*1536),(383-i)*1536)
    g.putImageData(img,0,0)
    return canvas.toDataURL('image/jpeg',.91)
  }finally{
    renderer.setRenderTarget(prev);target.dispose()
    bust.traverse(o=>o.geometry?.dispose())
    mat.dispose();u.motion.value.dispose();hair.material.dispose()
  }
}
