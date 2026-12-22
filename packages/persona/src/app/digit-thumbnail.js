import * as T from 'three'
import {createPoser} from '../posing/index.js'
import {createExtremities} from '../extremities/index.js'
import {createSurface,studioLook} from '../studio/fabric.js'
import {makeLight} from '../studio/rig-light.js'
import {createToeRefinement} from '../extremities/toe-refinement.js'
import {contactSurface} from '../studio/contact-surface.js'

const width=224,height=168
const cache=new Map()
const idle=fn=>window.requestIdleCallback?window.requestIdleCallback(fn,{timeout:750}):requestAnimationFrame(fn)

export function fitThumbnail(camera,box){
  const v=new T.Vector3()
  const size=box.getSize(v)
  const half=Math.max(size.y,size.x*height/width)*.55
  const center=box.getCenter(v)
  center.z=0
  camera.position.add(center.applyQuaternion(camera.quaternion))
  camera.right=half*width/height;camera.left=-camera.right
  camera.top=half;camera.bottom=-half
  camera.updateProjectionMatrix()
  camera.updateMatrixWorld()
  return camera
}

// A private solver instance uses the installed rig's neutral bind. The main
// editor reuses its pose, skinning and measurement arrays while dragging.
async function makeStudio(body){
  const neutral={positions:body.anchor,joints:Float32Array.from(body.jointBase,v=>v*.01),rotations:body.jointRotation}
  const pose=createPoser(body),limbs=createExtremities(body)
  const surface=await createSurface(body)
  surface.material.defines.STUDIO_PREVIEW=1
  const geometry=new T.BufferGeometry()
  geometry.setIndex(new T.BufferAttribute(body.triangles,1))
  for(const [key,attr] of Object.entries(surface.attributes))geometry.setAttribute(key,attr)
  const mesh=new T.Mesh(geometry,surface.material)
  let tips,contact,normals
  mesh.castShadow=mesh.receiveShadow=true
  const scene=new T.Scene(),light=makeLight(scene)
  scene.add(mesh)
  light.key.shadow.mapSize.set(512,512)
  Object.assign(light.key.shadow.camera,{left:-.17,right:.17,bottom:-.17,top:.17})
  light.key.shadow.camera.updateProjectionMatrix()
  light.key.shadow.normalBias=.00032
  const target=new T.WebGLRenderTarget(width,height,{colorSpace:T.SRGBColorSpace,samples:4})
  const pixels=new Uint8Array(width*height*4)

  function capture(renderer,camera){
    const prev=renderer.getRenderTarget(),face=renderer.getActiveCubeFace(),level=renderer.getActiveMipmapLevel()
    const {needsUpdate,enabled}=renderer.shadowMap
    try{
      renderer.setRenderTarget(target)
      renderer.shadowMap.enabled=renderer.shadowMap.needsUpdate=true
      renderer.clear()
      renderer.render(scene,camera)
      renderer.readRenderTargetPixels(target,0,0,width,height,pixels)
    }finally{
      Object.assign(renderer.shadowMap,{enabled,needsUpdate})
      renderer.setRenderTarget(prev,face,level)
    }
    const image=new ImageData(width,height),row=4*width
    for(let j=0;j<height;j++)image.data.set(pixels.subarray(j*row,(j+1)*row),(height-1-j)*row)
    return image
  }
  function draw(renderer,identity,side,recipe){
    const {digits,look}=recipe.apply({digits:{left:{},right:{}},look:{...studioLook}},identity,side,{pose:true})
    const rest=limbs.sculpt(neutral,digits)
    const posed=pose(rest,'a',{clearance:false,angles:limbs.angles(digits,null,'a')})
    const m=limbs.finish(posed,digits,{rest})
    const settings=look[recipe.part+'Detail']
    const detail=settings&&recipe.detail({body,mesh,rest:rest.positions,settings,digits})
    try{
      detail?.update({positions:m.positions,digits,time:0,pressure:m.footPressure})
      if(!geometry.attributes.position)geometry.setAttribute('position',new T.BufferAttribute(m.positions,3))
      geometry.attributes.position.array=m.positions
      geometry.attributes.position.needsUpdate=true
      if(normals)geometry.attributes.normal.array=normals
      geometry.computeVertexNormals()
      normals=geometry.attributes.normal.array
      surface.update(look)
      const plates=recipe.sync({body,mesh,m:{...m,digits,restPositions:rest.positions,restRotations:rest.rotations},look,geometry})
      // Only feet use the refined toe patch. Restore the source arrays
      // before drawing the next card, which may be a hand.
      let patch
      if(recipe.part==='foot'){
        tips??=createToeRefinement(body)
        contact??=contactSurface()
        patch=tips.update({...m,normals},look,plates)
        if(patch?.seated){
          geometry.attributes.position.array=patch.seated.positions
          geometry.attributes.normal.array=patch.seated.normals
        }
      }
      geometry.computeBoundingBox()
      geometry.computeBoundingSphere()
      if(patch)mesh.geometry=contact.update(geometry,patch)
      return capture(renderer,recipe.frame(body,m.positions,side,mesh,light))
    }finally{
      detail?.dispose()
      mesh.geometry=geometry
      recipe.dispose(mesh)
    }
  }
  function dispose(){
    geometry.dispose()
    surface.material.dispose()
    light.dispose()
    tips?.dispose()
    contact?.dispose()
    target.dispose()
  }
  return {body,draw,dispose}
}

// Keep the studio only while visible cards are being filled. Neither the
// library database nor the project stores a copy of the rendered pixels.
let studio,release,running
const visible=new Map()
function schedule(){
  if(running)return
  running=true
  idle(async()=>{
    const first=visible.entries().next().value
    if(!first){running=false;return}
    const [canvas,{ctx,identity,side,key,observer,recipe}]=first
    observer.disconnect()
    visible.delete(canvas)
    clearTimeout(release)
    try{
      const {body,stage}=ctx
      if(!canvas.isConnected)return
      if(!body?.anchor||!stage?.renderer)throw Error('Preset preview requires an active character.')
      if(!cache.has(key)){
        if(studio?.body!==body){
          studio?.dispose()
          studio=null
          studio=await makeStudio(body)
        }
        if(!canvas.isConnected||stage!==ctx.stage||body!==ctx.body)return
        cache.set(key,studio.draw(stage.renderer,identity,side,recipe))
        if(cache.size>32)cache.delete(cache.keys().next().value)
      }
      canvas.getContext('2d').putImageData(cache.get(key),0,0)
    }catch(error){
      canvas.replaceWith(Object.assign(document.createElement('span'),{textContent:'Preview unavailable',title:error.message}))
    }finally{
      running=false
      if(visible.size)schedule()
      release=setTimeout(()=>{studio?.dispose();studio=null},3000)
    }
  })
}

export function digitThumbnail(ctx,item,recipe){
  const canvas=Object.assign(document.createElement('canvas'),{width,height})
  canvas.setAttribute('aria-hidden','true')
  const side=ctx.side==='left'?'left':'right',identity=item.identity
  const key=JSON.stringify([recipe.part,side,identity[side]])
  if(cache.has(key))canvas.getContext('2d').putImageData(cache.get(key),0,0)
  else{
    const observer=new IntersectionObserver(([entry])=>{
      if(!entry.isIntersecting){
        visible.delete(canvas)
        if(!canvas.isConnected)observer.disconnect()
        return
      }
      visible.set(canvas,{ctx,identity,side,key,observer,recipe})
      schedule()
    })
    observer.observe(canvas)
  }
  return canvas
}
