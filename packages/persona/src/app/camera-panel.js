import {creatorCamera,patchOptics,readOptics,standardLens} from '../studio/optics.js'
import {div,span,button,h,attr,fmt,toggle,clamp} from './ui.js'
import './camera-panel.css'
export function cameraPanel(ctx,draft,change){
  const api=ctx.body.native?.camera??standardLens
  const body=div('camera-settings stack')
  const fields={}
  let current
  function apply(patch){
    change('camera',patchOptics(draft.camera,patch,api))
    refresh()
  }
  const presets=div('choose lens-picks')
  const buttons=[35,50,100].map(mm=>button(mm+' mm',()=>apply({fov:api.field(mm)})))
  presets.append(...buttons)
  const pair=(label,key,min,max,unit,step,write)=>{
    const el=attr(h('input'),{type:'number',min,max,step:'any','aria-label':label,inputmode:'decimal'})
    el.onkeydown=e=>{
      if(e.key==='Enter'){e.preventDefault();el.blur()}
      else if(e.key==='Escape'){e.preventDefault();e.stopPropagation();refresh();el.blur()}
      else if(e.key==='ArrowUp'||e.key==='ArrowDown'){
        e.preventDefault()
        el.value=fmt(clamp((+el.value||0)+step*(e.key==='ArrowUp'?1:-1)*(e.shiftKey?10:1),min,max),3)
        el.dispatchEvent(new Event('input',{bubbles:true}))
      }
    }
    el.onblur=()=>{
      if(el.value===fmt(current[key],key==='speed'?2:3))return
      if(el.value==='')return refresh()
      const n=clamp(+el.value,min,max)
      if(write)write(n)
      else apply({[key]:n})
    }
    fields[key]=el
    return h('label','camera-pair',span('',label),div('camera-box',el,span('',unit)))
  }
  const far=pair('Far view plane','far',.01,100000,'cm',1,z=>apply({far:z}))
  const infinite=toggle('Infinite far plane',false,on=>apply({far:on?0:8000}))
  const ortho=toggle('Orthographic',false,on=>apply({ortho:on}))
  const status=span('camera-status')
  function refresh(){
    current=readOptics(draft.camera,ctx.stage.cropGate||ctx.stage.camera.aspect,api)
    for(const [k,input] of Object.entries(fields))input.value=fmt(current[k],k==='speed'?2:3)
    infinite.querySelector('input').checked=!current.far
    ortho.querySelector('input').checked=current.ortho
    fields.far.disabled=!current.far
    if(!current.far)fields.far.value=''
    fields.far.placeholder='∞'
    buttons.forEach((b,i)=>b.setAttribute('aria-pressed',String(Math.abs(current.focal-[35,50,100][i])<.001)))
    status.textContent=current.legacy?'Saved framing · equivalent lens':'Super 35 · '+fmt(api.defaults[3])+' mm'
  }
  body.append(status,presets,
    pair('Focal length','focal',1,1000,'mm',1,v=>apply({fov:api.field(v)})),
    pair('Field of view','fov',1,170,'°',.1),
    pair('Near view plane','near',.001,100,'cm',.1),
    far,div('split',infinite,ortho),
    pair('Navigation speed','speed',.1,4,'×',.1),
    button('Reset camera defaults',()=>apply(creatorCamera(api)),'RotateCcw','secondary fill'))
  refresh()
  return body
}
