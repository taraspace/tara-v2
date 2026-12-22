import {BackSide,BufferGeometry,DoubleSide,Mesh,WebGLRenderTarget} from 'three'
import {nightDesigns} from './night.js'
import {receivesLayerLight} from './layer-light.js'
import {createGarmentMaterial,materialFields} from './shader.js'
import {woolPixels} from './shader-wool.js'
import {ribPixels} from './night/knitCrew-yarn.js'

// The default Sand pieces can remain underneath a new accessory.
const supported=new Set([...Object.keys(nightDesigns),'stocking','sandTop','sandShorts'])

// The two immutable knit tiles are shared by all stages. Prime the pixels
// once, independently of the shaders. A live material can still make them
// synchronously if a browser blocks workers or a project opens directly.
let yarn
function prepareYarn(){
  if(typeof Worker==='undefined')return
  return yarn??=new Promise(resolve=>{
    let worker
    function finish(){clearTimeout(timer);worker?.terminate();resolve()}
    const timer=setTimeout(finish,5000)
    try{worker=new Worker(new URL('./yarn-worker.js',import.meta.url),{type:'module'})}
    catch{finish();return}
    worker.onerror=worker.onmessageerror=finish
    worker.onmessage=({data})=>{
      woolPixels(data.wool)
      ribPixels(data.rib)
      finish()
    }
  })
}

// Keep only choices that change the program. Neither the wearer's geometry
// nor the artist's images belong in the library's cache.
function variant({shader,knitVersion,twoSided,opacity,...values}){
  const settings={shader,knitVersion,twoSided,opacity:opacity<1?.5:1}
  for(const {key,type} of materialFields(shader,knitVersion)){
    if(type==='texture'&&values[key])settings[key]='data:image/png;base64,AA=='
  }
  return settings
}

// Three releases a program when its last material goes away. Keeping just
// the compile-only materials lets consecutive looks reuse the same programs
// even when the old outfit is removed before the new meshes are drawn.
export function createGarmentPrograms(stage){
  const {renderer}=stage,cache=new Map(),geometry=new BufferGeometry()
  let target,disposed=false
  function drop(key){
    const entry=cache.get(key)
    entry.live=false
    cache.delete(key)
    for(const m of entry.materials)m.dispose()
  }
  function dispose(){
    disposed=true
    for(const key of cache.keys())drop(key)
    target?.dispose()
    geometry.dispose()
  }
  function submit(materials,linear,transmission){
    const mesh=new Mesh(geometry,materials)
    // Three keys shaders by the active target's color space. Epic and High
    // draw to a linear buffer. A direct studio view draws to the canvas.
    try{
      if(linear)renderer.setRenderTarget(target??=new WebGLRenderTarget(1,1))
      renderer.compile(mesh,stage.camera,stage.scene)
      // Resting hosiery draws both sides in one pass. Pulling it off the
      // skin needs ordered back/front passes. Link those on the same
      // compile-only materials before the first pointer move.
      const knit=materials.filter(m=>m.defines.CLOTH_KNIT&&m.transparent&&m.side===DoubleSide&&m.forceSinglePass)
      if(knit.length){
        mesh.material=knit
        for(const m of knit)m.forceSinglePass=false
        try{renderer.compile(mesh,stage.camera,stage.scene)}
        finally{for(const m of knit)m.forceSinglePass=true}
      }
      // Even when the main view draws directly to the canvas, the glasses
      // and eye shell see opaque garments through a separate linear pass.
      if(!linear&&transmission){
        renderer.setRenderTarget(target??=new WebGLRenderTarget(1,1))
        mesh.material=materials.filter(m=>!m.transparent&&!m.transmission)
        renderer.compile(mesh,stage.camera,stage.scene)
      }
      const glass=materials.filter(m=>m.transmission>0&&m.side===DoubleSide)
      if(glass.length&&!renderer.extensions.has('WEBGL_multisampled_render_to_texture')){
        // Three renders the inside of a transmissive frame in a second pass.
        mesh.material=glass
        for(const m of glass)m.side=BackSide
        renderer.compile(mesh,stage.camera,stage.scene)
        for(const m of glass)m.side=DoubleSide
      }
      renderer.getContext().flush()
    }finally{
      if(renderer.getRenderTarget())renderer.setRenderTarget(null)
    }
  }
  async function link(items,only){
    if(disposed||renderer.getRenderTarget()||renderer.getContext().isContextLost())return false
    const linear=!!stage.quality.stats.processing
    const entries=[],fresh=[]
    try{
      let transmission=!linear&&items.some(i=>i.visible&&i.type==='glasses')
      if(!linear&&!transmission)stage.scene.traverseVisible(o=>{
        if(o.material?.transmission>0)transmission=true
      })
      for(const {type,regions,visible} of items){
        if(!visible||only&&type!==only||!supported.has(type))continue
        const layers=receivesLayerLight(type,items)
        const parts=Object.entries(regions).map(([id,r])=>[id,variant(r.material)])
        const key=JSON.stringify([type,layers,parts,linear,transmission,renderer.shadowMap.enabled])
        let entry=cache.get(key)
        if(entry){
          cache.delete(key)
          cache.set(key,entry)
        }else{
          entry={key,materials:[],live:true}
          cache.set(key,entry)
          fresh.push(entry)
          for(const [region,settings] of parts){
            const m=createGarmentMaterial(settings,{type,region,precompile:true})
            if(layers)m.defines.CLOTH_LAYER_CONTACT=1
            entry.materials.push(m)
          }
        }
        entries.push(entry)
      }
      if(fresh.length)submit(fresh.flatMap(entry=>entry.materials),linear,transmission)
      while(cache.size>32)drop(cache.keys().next().value)
      // Three r181 compileAsync polls only the last side and cannot cancel
      // its timer when the stage is closed. Poll all variants while live.
      if(!renderer.extensions.has('KHR_parallel_shader_compile'))return false
      const programs=new Set()
      for(const {materials} of entries)for(const m of materials){
        for(const program of renderer.properties.get(m).programs.values())programs.add(program)
      }
      const linked=[...programs],end=performance.now()+15000
      while(!disposed&&!renderer.getContext().isContextLost()&&entries.every(e=>e.live)){
        if(linked.every(p=>p.isReady())){
          // Complete Three's lazy reflection before any draw can put a
          // slow GPU pipeline build ahead of the next location query.
          for(const p of linked)p.getUniforms()
          return true
        }
        if(performance.now()>end)return false
        await new Promise(resolve=>setTimeout(resolve,16))
      }
    }catch(error){
      for(const entry of fresh)if(cache.get(entry.key)===entry)drop(entry.key)
      console.warn('Garment precompile unavailable.',error)
    }
    return false
  }
  async function warm(items){
    if(disposed)return false
    const tiles=items.some(i=>i.visible&&(i.type==='knitCrew'||i.type==='beanie'))?prepareYarn():null
    const ready=await link(items)
    await tiles
    return ready&&!disposed
  }
  return {warm,warmStockings:items=>link(items,'stocking'),dispose}
}
