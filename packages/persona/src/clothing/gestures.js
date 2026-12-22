import {Plane,Raycaster,Vector2,Vector3} from 'three'
import {supportsTool,surfaceFamily} from './definitions.js'

// Work in the figure's local space. The comparison view translates its group.
// Capture only a hit on visible clothing so empty space retains orbit and pan.
export function bindGarmentGestures(ctx,ui){
  const stage=ctx.stage,canvas=stage.renderer.domElement
  const mouse=new Vector2(),ray=new Raycaster(),plane=new Plane(),point=new Vector3()
  const listeners=new AbortController()
  let drag,hover,hoverEvent
  const enabled=()=>ui.canInteract()&&!ctx.dom.finder.active
  function pointer(event){
    const rect=canvas.getBoundingClientRect()
    mouse.set(2*(event.clientX-rect.left)/rect.width-1,1-2*(event.clientY-rect.top)/rect.height)
    ray.setFromCamera(mouse,stage.camera)
  }
  function target(e){
    const layers=ui.instances()
    if(!layers.length)return
    pointer(e)
    let closest,owner
    for(const layer of layers){
      const {instance,item}=layer
      // An opening has no triangles in the visible mesh. Use the intact
      // surface for this layer alone, keeping all other layers as occluders.
      const proxy=ui.mode==='repair'&&item.id===ui.selectedId()&&instance.repairMesh
      const hit=ray.intersectObject(proxy||instance.group,true)[0]
      if(hit&&(!closest||hit.distance<closest.distance)){owner=layer;closest=hit}
    }
    if(!owner)return
    // While testing a moving knit the other worn layers still come from
    // the motion cache. A hit on one of those must block a grip behind it.
    const cover=ui.occluders?.()
    if(cover?.length&&ray.intersectObjects(cover,false)[0]?.distance<closest.distance)return
    // Avoid a rear panel grabbing through the torso.
    const skin=ray.intersectObject(stage.figure.mesh,false)[0]
    if(skin&&skin.distance+.003<closest.distance)return
    const pick=owner.instance.pick(closest)
    if(pick)return {item:owner.item,instance:owner.instance,pick,point:closest.point}
  }
  function clearHover(){
    if(hover!=null)cancelAnimationFrame(hover)
    hover=hoverEvent=null
    canvas.removeAttribute('data-repair-hit')
  }
  function showRepairTarget(){
    hover=null
    const hit=ui.mode==='repair'&&enabled()&&target(hoverEvent)
    hoverEvent=null
    const repairable=hit&&hit.item.id===ui.selectedId()&&supportsTool(hit.item,'repair',hit.pick.region)
      &&hit.instance.canRepair(hit.pick)
    canvas.toggleAttribute('data-repair-hit',!!repairable)
  }
  function down(e){
    if(drag||ctx.pending||e.button!==0||e.altKey||e.shiftKey||e.metaKey||e.ctrlKey||!enabled())return
    clearHover()
    const hit=target(e)
    if(!hit)return
    const {item,instance,pick}=hit,mode=ui.mode
    e.preventDefault();e.stopImmediatePropagation()
    if(item.id!==ui.selectedId()){
      ui.setMode('select')
      ui.select(item.id,pick.region)
      return
    }
    if(mode==='select'||ctx.sub==='Library'||item.region!==pick.region)ui.select(item.id,pick.region)
    if(mode==='select'||mode!==ui.mode)return
    if(instance.suspended)return ctx.notify('Restore the previous fit or reset the test before editing.')
    if(!supportsTool(item,mode,pick.region)){
      ctx.notify('This tool is unavailable on this region.')
      return
    }
    if(mode==='tear'||mode==='repair'){
      if(mode==='tear'&&!item.regions[pick.region].damage.enabled){
        ctx.notify('Turn on Allow runs for this region to tear it.')
        return
      }
      const repair=mode==='repair'
      const changed=repair?instance.repair(pick):instance.tear(pick)
      if(!changed)return ctx.notify(repair?'Choose an existing tear to repair.':'Cannot add a tear here.')
      const side=pick.side==='l'?'left':'right'
      ctx.notify((repair?'Repaired tear':'Test tear')+' · '+side+' '+item.regions[pick.region].name.toLowerCase())
      ui.wake()
      return
    }
    if((mode==='pull'||mode==='pin')&&instance.isOpen?.(pick))return ctx.notify('Grab the fabric beside the opening.')
    // Loose and tailored solvers still address a single particle.
    const grip=surfaceFamily(item)==='fitted'?pick:pick.index
    if(mode==='pin'){
      const cloth=instance.cloth
      const pin=cloth?.pinned?!cloth.pinned[pick.index]:undefined
      const result=instance.pin(grip,pin)
      ctx.notify((pin??result)?'Fabric pinned':'Pin released')
      ui.wake();return
    }
    plane.setFromNormalAndCoplanarPoint(stage.camera.getWorldDirection(new Vector3()),hit.point)
    if(stage.model?.preview&&pick.corners&&mode==='pull'){
      // Keep the target in the cursor plane as the animated leg moves.
      pick.dragNormal=instance.group.worldToLocal(hit.point.clone().add(plane.normal))
        .sub(instance.group.worldToLocal(hit.point.clone())).normalize()
    }
    drag={pointer:e.pointerId,instance,item,grip,mode,start:item.regions.band?.fit.height,changed:false}
    canvas.setPointerCapture(e.pointerId)
    const local=instance.group.worldToLocal(hit.point.clone())
    if(mode==='slide')drag.offset=drag.start-instance.slide(local,stage.model)
    else instance.pull(grip,local.toArray())
    ui.wake(instance)
  }
  function move(e){
    if(!drag){
      if(ui.mode==='repair'&&!e.buttons){
        hoverEvent=e
        hover??=requestAnimationFrame(showRepairTarget)
      }
      return
    }
    if(drag.pointer!==e.pointerId)return
    if(!enabled()||drag.item.id!==ui.selectedId()||drag.mode!==ui.mode)return cancel()
    pointer(e)
    if(!ray.ray.intersectPlane(plane,point))return
    const {instance,grip,mode}=drag
    instance.group.worldToLocal(point)
    if(mode==='slide'){
      const h=instance.slide(point,stage.model)+drag.offset
      const value=Math.max(0,Math.min(100,Math.round(h*10)/10))
      if(value===(drag.current??drag.start))return
      drag.current=value
      drag.changed=true
      ui.ribbonHeight(drag.item.id,value,'drag')
    }else instance.pull(grip,point.toArray())
    ui.wake(instance)
  }
  function end(e,cancel=false){
    if(!drag||e&&drag.pointer!==e.pointerId)return
    const {pointer,instance,item,mode,grip,changed,current,start}=drag
    drag=null
    cancel||=!enabled()||item.id!==ui.selectedId()||mode!==ui.mode
    if(mode==='slide'&&changed)ui.ribbonHeight(item.id,cancel?start:current,'commit')
    if(mode==='pull'&&e?.shiftKey&&!cancel)instance.pin(grip,true)
    instance.release(cancel)
    if(canvas.hasPointerCapture(pointer))canvas.releasePointerCapture(pointer)
    ui.wake(instance)
  }
  const cancel=()=>{clearHover();end(null,true)}
  const interrupt=e=>{
    if(!drag||e.pointerId!=null&&e.pointerId!==drag.pointer)return
    cancel()
    ui.setMode('select')
  }
  for(const [name,listener] of Object.entries({pointerdown:down,pointermove:move,pointerup:end,
    pointercancel:interrupt,lostpointercapture:interrupt,pointerleave:clearHover})){
    canvas.addEventListener(name,listener,{capture:true,signal:listeners.signal})
  }
  window.addEventListener('blur',interrupt,{signal:listeners.signal})
  return {cancel,get dragging(){return !!drag},dispose(){cancel();listeners.abort()}}
}
