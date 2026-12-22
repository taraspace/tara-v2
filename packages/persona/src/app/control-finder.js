import {Raycaster} from 'three'
import {breastControls} from '../epic/breasts.js'
import {gluteControls} from '../epic/glutes.js'
import {localControls} from '../epic/sculpt.js'
import {digitControls} from '../extremities/controls.js'
import {overallSizes} from './parts.js'
import {sculptOffsets} from './body-panel.js'
import {surfaceRegion,regionControls} from './control-regions.js'
import {$,attr,button,clamp,div,icon,pressed,span} from './ui.js'
import './control-finder.css'

const hint='Hover to find controls · Click to hold · Esc to exit'
const catalog={
  breasts:breastControls,glutes:gluteControls,digits:digitControls,sizes:overallSizes,
  offsets:{...sculptOffsets,...Object.fromEntries(localControls.map(([id,...spec])=>[id,spec]))}
}

function reveal(ctx,{tab,sub,id,region}){
  const {root,editor}=ctx.dom
  if(root.classList.contains('maximized'))ctx.maximize()
  const group=ctx.body.controls.find(c=>c.id===id)?.group
  if(region==='glutes'||group==='Lower Torso')ctx.gluteTab=region?'shape':'measure'
  if(region==='breasts'||group==='Upper Torso')ctx.breastTab=region?'shape':'measure'
  // Rebuild once, clearing the tool filter without reframing the camera.
  ctx.switchTab(tab,true,sub)
  const scope=region?$('.torso-controls[data-region="'+region+'"]',editor):editor
  const row=scope&&$('.param[data-control="'+id+'"]',scope)
  if(!row)return ctx.notify('This control is unavailable on the current model.')
  for(let p=row.parentElement;p&&p!==editor;p=p.parentElement)if(p.matches('details'))p.open=true
  row.inspect?.()
  row.classList.add('found-control')
  row.scrollIntoView({block:'center',behavior:'instant'})
  const input=$('.track',row)||$('input',row)
  input.focus({preventScroll:true})
  if(input.readOnly)ctx.notify('Fixed body · Choose Fit parametric body to edit measurements.')
  setTimeout(()=>row.classList.remove('found-control'),2600)
}

export function controlFinder(ctx,viewport,surface){
  const ray=new Raycaster()
  const dot=div('finder-dot'),menu=attr(div('finder-menu'),{role:'group'})
  const toggle=pressed(attr(button('Find controls',change,'MousePointer2','finder-toggle',
    'Find controls (I) · Hover or tap the model'),{'aria-label':'Find controls','aria-keyshortcuts':'I'}),false)
  let active=false,held=false,timer,down,origin
  function close(){
    clearTimeout(timer)
    if(menu.hidden)return
    dot.hidden=menu.hidden=true
    held=false;origin=null
  }
  close()
  function change(){
    close()
    active=!active
    pressed(toggle,active)
    viewport.classList.toggle('finding',active)
    if(active){
      if(ctx.adding){ctx.adding=false;ctx.panel(true)}
      ctx.view.stop()
      ctx.updateView()
      ctx.notify(hint)
    }else hideHint()
  }
  function hideHint(){
    if(ctx.dom.toast.textContent===hint)ctx.dom.toast.classList.remove('show')
  }
  function pick({target,clientX,clientY},lock){
    const view=surface(target)
    if(!view||ctx.loading)return close()
    // Cast in the rendered cell, but lay the menu out in the entire viewport.
    const cell=view.element.getBoundingClientRect()
    if(!cell.width||!cell.height)return close()
    const rect=viewport.getBoundingClientRect(),x=clientX-rect.left,y=clientY-rect.top
    const mesh=view.mesh??ctx.stage.figure.mesh
    ray.setFromCamera({x:2*(clientX-cell.left)/cell.width-1,y:1-2*(clientY-cell.top)/cell.height},view.camera)
    const hit=ray.intersectObject(mesh,false)[0]
    if(!hit)return close()
    const {face,barycoord:w}=hit
    const index=w.x>=w.y&&w.x>=w.z?face.a:w.y>=w.z?face.b:face.c
    const vertex=mesh.geometry.userData.toWelded?.[index]??index
    // The Tara body has no surface regions yet.
    if(!ctx.body.regionNames&&ctx.body.engine==='tara')return close()
    const key=surfaceRegion(ctx.body,vertex)
    if(!lock&&!menu.hidden&&menu.dataset.key===key&&Math.hypot(x-origin.x,y-origin.y)<24)return
    const {title,items}=regionControls(ctx,key,catalog)
    hideHint()
    origin={x,y};held=lock
    menu.dataset.key=key
    menu.setAttribute('aria-label',title+' controls')
    menu.replaceChildren(div('finder-title',icon(lock?'Pin':'Focus'),title))
    for(const item of items){
      const row=button(item.label,()=>reveal(ctx,item),'','finder-item')
      row.append(span('finder-source',item.region==='glutes'?'Glutes':item.region==='breasts'?'Breasts':item.tab==='Body'?item.sub:item.tab))
      menu.append(row)
    }
    menu.hidden=dot.hidden=false
    menu.scrollTop=0
    dot.style.left=x+'px';dot.style.top=y+'px'
    const room=Math.max(x,rect.width-x)-26
    menu.style.width=clamp(room,148,211)+'px'
    const width=menu.offsetWidth,height=menu.offsetHeight
    // Keep both legs visible when there is room on the outside.
    const right=x<width+26?x<rect.width/2:x>=rect.width/2&&x+width+26<=rect.width
    menu.style.left=clamp(right?x+20:x-20-width,6,rect.width-width-6)+'px'
    menu.style.top=clamp(y-46,6,rect.height-height-6)+'px'
  }
  // Wait for a short pause before casting. Moving from the hit into the
  // list cancels the next pick so the buttons never chase the pointer.
  const interactive=target=>target.closest('button,input,select,[role=button]')
  viewport.addEventListener('pointermove',e=>{
    if(!active||held||e.buttons||e.pointerType==='touch')return
    clearTimeout(timer)
    if(menu.contains(e.target))return
    timer=setTimeout(()=>interactive(e.target)?close():pick(e,false),menu.hidden?90:180)
  })
  viewport.addEventListener('pointerdown',e=>{
    down=active&&e.isPrimary&&e.button===0&&!e.altKey&&!interactive(e.target)&&surface(e.target)?e:null
  },true)
  // Wait for click so a touch cannot also activate a newly opened menu item.
  viewport.addEventListener('click',e=>{
    if(active&&down&&Math.hypot(e.clientX-down.clientX,e.clientY-down.clientY)<5)pick(e,true)
    down=null
  })
  viewport.addEventListener('pointercancel',()=>{down=null;close()})
  viewport.addEventListener('wheel',e=>{if(active&&!menu.contains(e.target))close()},{passive:true})
  viewport.addEventListener('pointerleave',()=>{if(active&&!held)close()})
  menu.onpointerenter=()=>clearTimeout(timer)
  window.addEventListener('pointerdown',e=>{if(active&&!menu.contains(e.target))close()},true)
  new ResizeObserver(close).observe(viewport)
  return {toggle,dot,menu,close,change,get active(){return active}}
}
