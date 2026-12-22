// DOM port of NixieFX's ViewportNavigationGizmo. Project the world basis
// using the active Three camera whenever the stage renders.
import {attr,button,div} from '../ui.js'
import {views} from '../../studio/view.js'
const axes=[['x','#ee5a6b','left','right'],['y','#93d13f','top','bottom'],['z','#4a96ec','front','back']]
function svg(tag,cls,props){
  const el=document.createElementNS('http://www.w3.org/2000/svg',tag)
  return attr(el,{class:'pg-nav-'+cls,...props})
}
export function navigation(ctx){
  const disc=svg('svg','gizmo-sphere',{width:92,height:92,viewBox:'0 0 92 92','aria-label':'Orbit camera or snap to an axis'})
  const center=svg('circle','center',{cx:46,cy:46,r:3.4})
  const mode=button('Persp',()=>ctx.toggleProjection(),'','pg-nav-mode','Toggle perspective / orthographic (5)')
  const root=div('pg-nav-gizmo',disc,mode)
  disc.append(svg('circle','disc',{cx:46,cy:46,r:42}))
  if(!ctx.toggleProjection){
    mode.remove()
    center.style.pointerEvents='none'
  }
  const handles=[]
  axes.forEach(([axis,color,positive,negative],index)=>{
    const stem=svg('line','stem',{x1:46,y1:46,stroke:color})
    disc.append(stem)
    for(const sign of [1,-1]){
      const plus=sign===1,r=plus?8.4:6.6,view=plus?positive:negative
      const label=views[view]+' ('+(plus?'+':'−')+axis.toUpperCase()+')'
      const node=svg('g','axis',{'data-axis':axis,'data-sign':sign,'data-view':view,role:'button','aria-label':label,tabindex:0})
      const hit=svg('circle','axis-hit',{r:11}),title=svg('title','title')
      title.textContent=label
      hit.append(title)
      const ball=svg('circle','ball',{r,stroke:color,fill:plus?color:'#1b1815'})
      const letter=svg('text','letter')
      if(plus)letter.textContent=axis.toUpperCase()
      node.append(hit,svg('circle','halo',{r:r+2.4}),ball,letter)
      node.onkeydown=e=>{
        if(e.key==='Enter'||e.key===' '){e.preventDefault();e.stopPropagation();ctx.view.orient(view)}
      }
      handles.push({node,sign,stem:plus?stem:null,index:index*4,ball,letter})
    }
  })
  disc.append(center)
  let order='',last=''
  function update(){
    const camera=ctx.stage.camera
    const projection=camera.isOrthographicCamera?'Ortho':'Persp'
    if(mode.textContent!==projection)mode.textContent=projection
    const m=camera.matrixWorldInverse.elements
    const key=camera.quaternion.toArray().join()
    if(key===last)return
    last=key
    for(const h of handles){
      const {index:i,sign}=h
      const x=46+29*m[i]*sign,y=46-29*m[i+1]*sign
      h.depth=m[i+2]*sign
      const opacity=.67+.33*h.depth
      h.node.setAttribute('transform','translate('+x+' '+y+')')
      h.ball.setAttribute('opacity',opacity)
      h.letter.setAttribute('opacity',opacity)
      if(h.stem)attr(h.stem,{x2:x,y2:y,opacity:opacity*.9})
    }
    handles.sort((a,b)=>a.depth-b.depth)
    const next=handles.map(h=>h.node.dataset.view).join()
    if(next!==order){disc.append(...handles.map(h=>h.node));order=next}
  }
  let drag
  disc.oncontextmenu=e=>e.preventDefault()
  disc.onpointerdown=e=>{
    if(e.button>2||drag)return
    e.preventDefault()
    disc.setPointerCapture(e.pointerId)
    drag={id:e.pointerId,pan:e.button!==0||e.shiftKey,x:e.clientX,y:e.clientY,view:e.target.closest('[data-view]')?.dataset.view,center:e.target===center}
  }
  disc.onpointermove=e=>{
    if(drag?.id!==e.pointerId)return
    const dx=e.clientX-drag.x,dy=e.clientY-drag.y
    if(!drag.moved&&Math.hypot(dx,dy)<4)return
    drag.moved=true;drag.x=e.clientX;drag.y=e.clientY
    if(drag.pan)ctx.view.pan(dx,dy)
    else ctx.view.rotate(dx,dy)
  }
  disc.onpointerup=e=>{
    if(drag?.id!==e.pointerId)return
    if(!drag.moved&&!drag.pan){
      if(drag.view)ctx.view.orient(drag.view)
      else if(drag.center)ctx.toggleProjection()
    }
    drag=null
  }
  disc.onlostpointercapture=()=>{drag=null}
  disc.addEventListener('wheel',e=>{
    e.preventDefault()
    ctx.view.zoom(Math.exp(-e.deltaY*(e.deltaMode?.04:.001)),false)
  },{passive:false})
  return {root,update}
}
