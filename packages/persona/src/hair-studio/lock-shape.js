import {N,stride} from './curves.js'
import {pickLocks,projectLocks} from './lock-picker.js'
import {shapeStroke,commitShape} from './shape-stroke.js'

// Use the guide texture for provisional edits. Refit and rerun contact only
// on release, so tracing a large lock does not rebuild its followers per event.
export function previewShape(studio,stroke){
  const {view,styled}=studio,delta=view.motion.image.data
  const guides=view.guides.visible?styled.out.slice():null
  delta.fill(0)
  for(const [id,path] of stroke?.hits??[]){
    let k=1
    for(let j=path[0];j<N;j++)for(let d=0;d<3;d++){
      const v=path[k++]*.00001
      delta[(id*N+j)*4+d]=v
      if(guides)guides[id*stride+3*j+d]+=v
    }
  }
  view.motion.needsUpdate=true
  if(guides)view.paint(guides)
}

export function shapeTool(ctx,ui,makeStroke=shapeStroke){
  const {stage}=ctx,studio=stage.figure.studio,canvas=stage.renderer.domElement
  const tracing=makeStroke===shapeStroke
  const ring=document.createElement('div'),line=document.createElement('canvas'),g=line.getContext('2d')
  ring.className='groom-cursor';line.className='groom-blade'
  ring.hidden=line.hidden=true
  document.body.append(ring,line)
  if(tracing)canvas.classList.add('scissors-active')
  const abort=new AbortController(),opts={capture:true,signal:abort.signal}
  const playing=()=>stage.model?.preview||stage.model?.hairPlayback
  let drag,frame
  function cancel(){
    if(!drag)return
    const {pointer,orbit,view}=drag
    drag=null;line.hidden=ring.hidden=true
    cancelAnimationFrame(frame);frame=0
    stage.orbit.enabled=orbit
    if(canvas.hasPointerCapture(pointer))canvas.releasePointerCapture(pointer)
    if(view===studio.view&&!playing())studio.stop()
    studio.brush(false);stage.render()
  }
  const valid=()=>drag.view===studio.view&&drag.groom===ctx.s.look.groom&&drag.tool===ui.tool&&
    studio.root.visible&&!studio.source?.visible&&!playing()
  function active(e){
    if(drag?.pointer!==e.pointerId)return false
    e.stopImmediatePropagation()
    if(e.altKey||!valid()){cancel();return false}
    return true
  }
  function cursor(e){
    ring.hidden=e.altKey||!studio.root.visible||!!studio.source?.visible||!!playing()
    const size=2*ui.size+'px'
    Object.assign(ring.style,{left:e.clientX+'px',top:e.clientY+'px',width:size,height:size})
  }
  function add(e){
    const {points,rect}=drag,{x,y}=points.at(-1)
    const p={x:e.clientX-rect.left,y:e.clientY-rect.top}
    if(!tracing){points[1]=p;cursor(e);return}
    if(Math.hypot(p.x-x,p.y-y)<1)return
    if(points.length>=2048)drag.points=points.filter((_,i)=>i%2===0)
    drag.points.push(p)
  }
  function redraw(){
    frame=0
    if(!drag||!valid())return cancel()
    const {rect,points,trace,hits}=drag
    g.clearRect(0,0,rect.width,rect.height)
    g.beginPath()
    for(const p of points)g.lineTo(p.x,p.y)
    g.lineWidth=3;g.strokeStyle='#191529a0';g.stroke()
    g.lineWidth=1.5;g.strokeStyle='white';g.stroke()
    if(ui.tool==='Part'){
      const {x,y}=points[0]
      g.save();g.setLineDash([4,4]);g.lineWidth=1
      g.beginPath();g.moveTo(x,y-ui.size);g.lineTo(x,y+ui.size);g.stroke()
      g.restore()
    }
    g.fillStyle='#73ffdd'
    for(const hit of hits)g.fillRect(hit.x-2,hit.y-2,4,4)
    if(points.length>1){
      previewShape(studio,trace(points))
      stage.render()
    }
  }
  canvas.addEventListener('pointerdown',e=>{
    if(e.button!==0||e.altKey||drag||studio.source?.visible||!studio.root.visible||!studio.view)return
    e.stopImmediatePropagation()
    if(playing())return ctx.notify('Pause playback before shaping hair.')
    if(document.activeElement?.matches('.groom-studio input[type=number]'))document.activeElement.blur()
    if(abort.signal.aborted)return
    const rect=canvas.getBoundingClientRect(),start={x:e.clientX-rect.left,y:e.clientY-rect.top}
    drag={pointer:e.pointerId,orbit:stage.orbit.enabled,rect,points:[start],view:studio.view,groom:ctx.s.look.groom,tool:ui.tool}
    try{
      stage.orbit.enabled=false
      canvas.setPointerCapture(e.pointerId)
      studio.stop();studio.brush(true);stage.render()
      // A through-layer Sculpt can start on a fully occluded group. Its
      // weights come from projected guides and need no strand or depth pass.
      const through=!tracing&&(ui.tool==='Sculpt'||ui.tool==='Part')&&ui.through&&!ui.singleGuide
      const projection=through?{w:rect.width,h:rect.height}:projectLocks(stage,studio,rect.width,rect.height)
      const hits=through?[]:pickLocks(projection,start,ui)
      if(!through&&!hits.length){cancel();ctx.notify('Start the stroke on a visible lock.');return}
      drag.hits=hits
      drag.trace=makeStroke(projection,hits,stage.camera,studio.root)
      const ratio=devicePixelRatio
      line.width=Math.ceil(rect.width*ratio);line.height=Math.ceil(rect.height*ratio)
      Object.assign(line.style,{left:rect.left+'px',top:rect.top+'px',width:rect.width+'px',height:rect.height+'px'})
      g.scale(ratio,ratio);g.lineJoin=g.lineCap='round'
      if(tracing)ring.hidden=true
      else cursor(e)
      line.hidden=false
      redraw()
    }catch(error){cancel();ctx.error(error)}
  },opts)
  canvas.addEventListener('pointermove',e=>{
    if(!drag)return cursor(e)
    if(!active(e))return
    if(tracing)for(const sample of e.getCoalescedEvents?.()??[])add(sample)
    add(e)
    if(!frame)frame=requestAnimationFrame(()=>{
      try{redraw()}catch(error){cancel();ctx.error(error)}
    })
  },opts)
  canvas.addEventListener('pointerleave',()=>{ring.hidden=true},opts)
  canvas.addEventListener('pointerup',e=>{
    if(!active(e))return
    try{
      add(e)
      const stroke=drag.trace(drag.points)
      cancel()
      if(stroke)ctx.edit(state=>commitShape(state.look.groom,stroke))
    }catch(error){cancel();ctx.error(error)}
  },opts)
  for(const type of ['pointercancel','lostpointercapture'])canvas.addEventListener(type,e=>{
    if(drag?.pointer===e.pointerId)cancel()
  },opts)
  window.addEventListener('keydown',e=>{
    if(drag&&(e.key==='Escape'||e.key==='Alt')){e.stopImmediatePropagation();cancel()}
  },opts)
  window.addEventListener('blur',cancel,{signal:abort.signal})
  window.addEventListener('resize',cancel,opts)
  return ()=>{
    cancel();abort.abort();ring.remove();line.remove()
    if(tracing)canvas.classList.remove('scissors-active')
  }
}
