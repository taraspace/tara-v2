import {div,h,span} from './ui.js'
import './viewport-cursor.css'

// OrbitControls swaps rotate and pan on Shift/Ctrl/Meta. The editor sets
// its own left button in stage.js, while Custom mesh uses Three's defaults.
function gesture(e,studio){
  const swap=e.shiftKey||e.ctrlKey||e.metaKey
  if(e.type==='pointerdown'&&e.button===2)return swap?'rotate':'pan'
  if(e.type==='pointerdown'&&e.button===1)return 'zoom'
  return !swap&&(!studio||e.altKey)?'rotate':'pan'
}

function shortcuts(ctx,canvas){
  if(!ctx)return [
    ...(canvas.classList.contains('pinning')?[['Click','Place point']]:[]),
    ['Drag','Rotate'],['Shift / Ctrl','Pan']
  ]
  const orbit=['Alt + drag','Rotate']
  if(ctx.dom.finder.active)return [['Click','Hold controls'],orbit,['Esc','Exit']]
  if(ctx.adding&&ctx.tab==='Face'&&ctx.sub==='Precision'&&ctx.precision?.mode==='Smooth'){
    const mode=ctx.precision.brush.mode
    return [[mode==='Smooth'||mode==='Restore'?'Hold / drag':'Drag',mode],orbit,['Esc','Cancel']]
  }
  if(ctx.adding)return [['Click','Add point']]
  if(!ctx.s.rig){
    if(ctx.tab==='Face'&&ctx.sub==='Sculpt')
      return [orbit,['Shift + drag','Depth'],['Ctrl + click','Toggle point'],['Alt + click','Pin']]
    if(ctx.tab==='Face'&&ctx.sub==='Transform'&&ctx.faceTool==='screen')return [orbit,['Shift + drag','Depth']]
    if(ctx.sub==='Blend'&&['Body','Face'].includes(ctx.tab))
      return [orbit,['Shift',ctx.tab==='Face'?'Whole face':'Whole body'],['Ctrl + Shift','Face + body']]
    if(ctx.tab==='Pose'&&ctx.poseMirror&&['Preview','Skeleton','Posture'].includes(ctx.sub))
      return [orbit,['Shift','Skip mirror']]
  }
  if(ctx.tab==='Hair')return [orbit,['Wheel','Zoom']]
  if(canvas.parentNode.dataset.garmentTool)return [orbit,['Shift / Ctrl','Pan']]
  return [['Drag','Pan'],orbit,['Wheel','Zoom']]
}

// This only observes input. A tool can consume a press in capture phase,
// in which case its cursor stays in charge. Lock the gesture at mouse-down
// just as OrbitControls does, even when the user lets go of a modifier.
export function viewportCursor(controls,ctx=null){
  const canvas=controls.domElement,root=canvas.parentElement
  const hint=div('viewport-keys')
  hint.hidden=true
  root.append(hint)
  const events=new AbortController(),{signal}=events
  let inside=false,drag=null
  function show(e){
    const available=inside&&controls.enabled&&!ctx?.loading
    if(!available&&!drag){
      hint.hidden=true
      delete canvas.dataset.navigation
      return
    }
    const mode=drag?.mode||gesture(e,!!ctx)
    const ctrl=e.ctrlKey||e.metaKey
    const placing=ctx?.adding||canvas.classList.contains('pinning')
    if(mode==='rotate'&&(drag||!placing||e.altKey&&(!ctx||ctx.sub==='Precision'&&ctx.precision?.mode==='Smooth')))canvas.dataset.navigation='rotate'
    else if(!drag&&ctrl&&ctx?.tab==='Face'&&ctx.sub==='Sculpt'&&ctx.body.head?.picker&&!ctx.s.rig)canvas.dataset.navigation='point'
    else if(drag&&mode==='pan')canvas.dataset.navigation='pan'
    else if(!ctx&&mode==='pan')canvas.dataset.navigation='grab'
    else delete canvas.dataset.navigation

    hint.hidden=false
    hint.classList.toggle('held',!!(drag||e.altKey||e.shiftKey||ctrl))
    const keys=shortcuts(ctx,canvas)
    const paired=ctrl&&e.shiftKey&&keys.some(([key])=>key==='Ctrl + Shift')
    function active(key,label){
      if(drag)return mode===label.toLowerCase()
      if(paired||key==='Ctrl + Shift')return paired&&key==='Ctrl + Shift'
      return e.altKey&&key.startsWith('Alt')||e.shiftKey&&key.includes('Shift')||ctrl&&key.includes('Ctrl')
    }
    hint.replaceChildren(...keys.map(([key,label])=>span(active(key,label)?'active':'',h('kbd','',key),label)))
  }
  root.addEventListener('pointerenter',e=>{
    if(e.pointerType==='touch')return
    inside=true;show(e)
  },{signal})
  // After window blur the pointer can return without crossing the canvas edge.
  root.addEventListener('pointermove',e=>{
    if(!inside&&e.pointerType!=='touch'){inside=true;show(e)}
  },{signal})
  root.addEventListener('pointerleave',e=>{inside=false;show(e)},{signal})
  canvas.addEventListener('pointerdown',e=>{
    if(e.pointerType==='touch'||!controls.enabled||drag)return
    drag={id:e.pointerId,mode:gesture(e,!!ctx)}
    show(e)
  },{signal})
  const end=e=>{
    if(drag?.id!==e.pointerId)return
    drag=null;show(e)
  }
  for(const type of ['pointerup','pointercancel','lostpointercapture'])canvas.addEventListener(type,end,{signal})
  for(const type of ['keydown','keyup'])window.addEventListener(type,e=>{
    if(inside&&!drag&&!e.repeat&&['Alt','Shift','Control','Meta'].includes(e.key))show(e)
  },{signal})
  if(ctx)window.addEventListener('keyup',e=>{
    if(inside&&!drag&&['i','escape'].includes(e.key.toLowerCase()))show(e)
  },{signal})
  window.addEventListener('blur',e=>{inside=false;drag=null;show(e)},{signal})
  return ()=>{events.abort();hint.remove();delete canvas.dataset.navigation}
}
