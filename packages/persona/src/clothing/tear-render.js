import {packFetch} from '../platform/pack-reader.js'
import {tearMip} from './tear-mip.js'
import {Frustum,Matrix4,DataArrayTexture,DataTexture,FloatType,RGBAFormat,LinearFilter,LinearMipmapLinearFilter} from 'three'
import {garmentUniforms} from './shader.js'
import {MAX_DAMAGE_MARKS} from './damage-record.js'
import {setTearPixels} from './tear-pattern.js'
import {tearMasksLow,stockingDetail} from './stocking-pack.js'

// One immutable set of pattern variants for all active legs and previews.
// A grip updates only its small list of frames. Never rebuild the masks.
const url='/stockings/stocking-tears.bin'
const users=new Set(),bindings=new WeakMap()
let atlas,controller,loading,full,half
function activate(next){
  if(next===atlas)return
  // Keep both zoom levels resident while there are visible tears. Only
  // the temporary low-resolution placeholder is replaced permanently.
  if(atlas!==full&&atlas!==half)atlas.dispose()
  atlas=next
  for(const state of users)for(const u of state.slots)u.g_tearAtlas.value=atlas
}

const frustum=new Frustum(),projection=new Matrix4()
export function tearDetail(camera,height,distance){
  if(full&&half){
    const density=height*Math.abs(camera.projectionMatrix.elements[5])*.5/
      (camera.isPerspectiveCamera?Math.max(camera.near,distance-.32):1)
    let high=!camera.userData.studioViewport
    for(const state of users){
      const m=state.mesh
      if(m?.geometry.boundingBox&&!state.editing){
        projection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse).multiply(m.matrixWorld)
        if(!frustum.setFromProjectionMatrix(projection).intersectsBox(m.geometry.boundingBox))continue
      }
      if(state.editing||density*state.extent>(atlas===full?320:440)){high=true;break}
    }
    activate(high?full:half)
  }
  return atlas?.image.width??0
}
function texture(bytes,size,layers){
  const tex=new DataArrayTexture(bytes,size,size,layers)
  tex.minFilter=LinearMipmapLinearFilter
  tex.magFilter=LinearFilter
  tex.generateMipmaps=true
  tex.needsUpdate=true
  return tex
}
async function load(request){
  try{
    const response=await packFetch(url,{signal:request.signal})
    if(!response.ok)throw Error('HTTP '+response.status)
    const data=new Uint8Array(await new Response(response.body.pipeThrough(new DecompressionStream('deflate'))).arrayBuffer())
    if(request!==controller)return
    if(data.length!==8*1024*1024*4)throw Error('Invalid stocking mask size')
    setTearPixels(data)
    activate(full=texture(data,1024,8))
    for(const state of users)state.refresh?.()
    tearMip(data,1024,()=>new Promise(resolve=>setTimeout(()=>resolve(request===controller),0))).then(mip=>{
      if(!mip||request!==controller)return
      half=texture(mip,512,8)
      for(const state of users)state.refresh?.()
    })
    return true
  }catch(e){
    if(!request.signal.aborted)console.error('Stocking detail failed to load',e)
  }
}
function retain(state){
  if(!users.size){
    atlas=texture(tearMasksLow,128,7)
    controller=new AbortController()
    loading=load(controller)
  }
  users.add(state)
}
function release(state){
  if(!users.delete(state))return
  state.table?.dispose()
  for(const u of state.slots){
    u.g_tearAtlas.value=u.g_tearTable.value=null
    u.g_tearRange.value.set(0,0)
  }
  if(!users.size){
    controller.abort()
    controller=loading=null
    for(const tex of new Set([atlas,full,half]))tex?.dispose()
    atlas=full=half=null
    setTearPixels(null)
  }
}

// A neutral export can build and discard its own shell synchronously.
// Keep the CPU pixels alive until the portable maps have been written.
export async function withTearPixels(items,bake){
  if(!items.some(item=>item.damageBake?.generator===2))return bake()
  const token={slots:[]}
  retain(token)
  try{
    if(!await loading)throw Error('Stocking tear artwork is unavailable. Reload the editor before exporting.')
    return bake()
  }finally{release(token)}
}

export function bindTears(materials,runs,refresh,mesh){
  if(!stockingDetail||typeof document==='undefined'||!runs)return
  let state=bindings.get(materials)
  if(state)state.mesh=mesh
  if(state?.runs===runs)return
  if(!runs.some(r=>r.pattern)){
    if(state){state.runs=runs;release(state)}
    return
  }
  if(!state){
    state={slots:materials.map(garmentUniforms),refresh,mesh}
    bindings.set(materials,state)
    materials[0].addEventListener('dispose',()=>release(state))
  }
  state.runs=runs
  state.editing=runs.some(r=>r.preview)
  state.extent=runs.reduce((size,r)=>r.pattern?Math.max(size,1/r.uAxis.length(),1/r.vAxis.length()):size,0)
  if(!users.has(state)){
    retain(state)
    state.table=new DataTexture(new Float32Array(MAX_DAMAGE_MARKS*16),4,MAX_DAMAGE_MARKS,RGBAFormat,FloatType)
  }
  const data=state.table.image.data
  let count=0
  for(let i=0;i<materials.length;i++){
    const start=count,u=state.slots[i]
    for(const r of runs){
      if(!r.pattern||r.region!==materials[i].name)continue
      const k=count++*16
      r.center.toArray(data,k);data[k+3]=r.depth
      r.uAxis.toArray(data,k+4);data[k+7]=r.u
      r.vAxis.toArray(data,k+8);data[k+11]=r.v
      data[k+12]=r.pattern.hole
      data[k+13]=r.pattern.run
      data[k+14]=r.runScale
      data[k+15]=r.preview?-r.progress:r.kind==='opening'?1:r.progress
    }
    u.g_tearTable.value=state.table
    u.g_tearAtlas.value=atlas
    u.g_tearRange.value.set(start,count)
  }
  state.table.needsUpdate=true
}
