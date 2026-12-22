import {Frustum,Sphere,Matrix4,Vector4} from 'three'
import {previewIndexBuffer} from './preview-index.js'

export function choosePatch(patch,pixelsPerMetre,limit){
  const {levels,level=-1}=patch
  let i=-1
  while(i+1<levels.length&&levels[i+1].error*pixelsPerMetre<=limit*(i<level?1:.8))i++
  return i
}

const candidates=new WeakMap()
export function previewSurfaceMesh(mesh,animated=false){
  if(mesh.geometry.index?.count>=6000)candidates.set(mesh,{animated})
}

// Only the studio color draw borrows the short list. Shadows, exports,
// picking and solvers use the master.
function install(mesh,record){
  const geo=mesh.geometry,{index,groups}=geo,full=index.array
  const compact=previewIndexBuffer(geo)
  const ranges=new Map(groups.map(g=>[g,{start:g.start,count:g.count,size:0}]))
  const view=new Matrix4(),region=new Sphere()
  let enabled=false
  mesh.onBeforeShadow=()=>geo.setIndex(index)
  mesh.onBeforeRender=(renderer,scene,camera,geometry,material,group)=>{
    const range=ranges.get(group)
    if(!enabled||!range||material.wireframe||!camera.userData.studioViewport)return geo.setIndex(index)
    group.count=range.size
    geo.setIndex(compact)
  }
  mesh.onAfterRender=(renderer,scene,camera,geometry,material,group)=>{
    geo.setIndex(index)
    const range=ranges.get(group)
    if(range)group.count=range.count
  }
  record.update=(camera,height,stats,frustum)=>{
    const {patches,version,animated}=record
    const changed=geo.attributes.position.version!==version
    enabled=!!patches&&(!changed||animated)
    if(!enabled)return
    const m=view.multiplyMatrices(camera.matrixWorldInverse,mesh.matrixWorld).elements
    const scale=mesh.matrixWorld.getMaxScaleOnAxis()
    const focal=.5*height*Math.abs(camera.projectionMatrix.elements[5])*scale
    const sphere=geo.boundingSphere
    const limit=(changed?.22:.38)*(camera.userData.previewError||1)
    let rebuild=false
    for(const p of patches){
      if(!p.levels.length)continue
      // Moving cloth uses the current whole-item envelope. Never use a
      // stale rest-space depth to simplify a sleeve near the lens.
      const {x,y,z}=changed?sphere.center:p
      const depth=-(m[2]*x+m[6]*y+m[10]*z+m[14])-scale*(changed?sphere.radius:p.radius)
      const density=camera.isPerspectiveCamera?focal/Math.max(camera.near,depth):focal
      // Static patches have individual camera bounds. When the geometry
      // deforms, only the current per-item envelope is safe for culling.
      region.center.set(x,y,z).applyMatrix4(mesh.matrixWorld)
      region.radius=scale*(p.radius+.002)
      const level=!changed&&!frustum.intersectsSphere(region)?-2:choosePatch(p,density,limit)
      if(p.level!==level){p.level=level;rebuild=true}
    }
    if(rebuild){
      let i=0
      compact.clearUpdateRanges()
      for(const [group,r] of ranges){
        r.size=0
        while(i<patches.length&&patches[i].start<group.start+r.count){
          const p=patches[i++]
          if(p.level===-2)continue
          const src=p.levels[p.level]?.list??full.subarray(p.start,p.start+p.count)
          compact.array.set(src,r.start+r.size)
          r.size+=src.length
        }
        if(r.size)compact.addUpdateRange(r.start,r.size)
      }
      if(compact.updateRanges.length)compact.needsUpdate=true
    }
    stats.master+=full.length/3
    for(const r of ranges.values())stats.selected+=r.size/3
  }
}

export function previewGeometry(redraw){
  const frustum=new Frustum(),projection=new Matrix4()
  const viewport=new Vector4(),stats={master:0,selected:0,bytes:0}
  let worker,pending,request=0,failed=false,retry
  function kick(){
    if(!request)request=requestAnimationFrame(()=>{request=0;redraw()})
  }
  function build(mesh,record){
    const geo=mesh.geometry,{position,normal,uv}=geo.attributes
    if(!normal||!geo.groups.length)return
    if(!worker){
      worker=new Worker(new URL('./preview-patches-worker.js',import.meta.url),{type:'module',name:'Garment detail'})
      worker.onerror=e=>{
        console.warn('Using original garment geometry',e.message)
        failed=true;pending=null;worker.terminate()
      }
      worker.onmessage=({data})=>{
        const r=pending
        pending=null
        if(!r.disposed){
          if(data.error)console.warn('Using original garment geometry',data.error)
          else if(data.patches.some(p=>p.levels.length)){
            r.patches=data.patches
            if(!r.update)install(r.mesh,r)
            r.bytes=r.patches.reduce((n,p)=>p.levels.reduce((s,l)=>s+l.list.byteLength,n),r.mesh.geometry.index.array.byteLength)
            stats.bytes+=r.bytes
          }
        }
        kick()
      }
    }
    if(!record.mesh){
      record.mesh=mesh
      geo.addEventListener('dispose',()=>{
        record.disposed=true
        stats.bytes-=record.bytes||0
        record.patches=null
      })
    }
    stats.bytes-=record.bytes||0
    record.bytes=0
    record.patches=null
    record.version=record.observed=position.version
    pending=record
    // Motion attributes may be subarrays of a whole outfit sample. Do not
    // clone unrelated body, contact and garment channels into this worker.
    const channel=({array})=>array.byteLength===array.buffer.byteLength?array:array.slice()
    worker.postMessage({positions:channel(position),normals:channel(normal),indices:geo.index.array,groups:geo.groups,uv:uv&&channel(uv)})
  }
  function prepare(renderer,scene,camera){
    if(!camera.userData.studioViewport||typeof Worker==='undefined')return
    const now=performance.now(),height=renderer.getCurrentViewport(viewport).w
    frustum.setFromProjectionMatrix(projection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse))
    stats.master=stats.selected=0
    scene.traverseVisible(mesh=>{
      if(mesh.userData.previewGarmentId!=null&&mesh.frustumCulled){
        mesh.userData.outOfView=!frustum.intersectsObject(mesh)
        if(mesh.userData.outOfView)return
      }
      const record=candidates.get(mesh)
      if(!record||record.disposed)return
      const version=mesh.geometry.attributes.position.version
      // A moving pin can invalidate a patch every frame. Keep the master
      // until the refit settles, with at most one job and one wakeup.
      if(record.version!==undefined&&!record.animated&&record.observed!==version){
        record.observed=version
        record.readyAt=now+150
      }
      if(!pending&&!failed&&(record.version===undefined||!record.animated&&record.version!==version)){
        if(record.readyAt>now){
          if(!retry)retry=setTimeout(()=>{retry=0;kick()},155)
        }else build(mesh,record)
      }
      record.update?.(camera,height,stats,frustum)
    })
  }
  return {prepare,stats,dispose(){clearTimeout(retry);worker?.terminate();cancelAnimationFrame(request)}}
}
