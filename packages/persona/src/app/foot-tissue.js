import {attr,button,choose,div,fmt,h,pressed,select,span,tool} from './ui.js'
import {createFootAnatomy} from '../extremities/foot-anatomy.js'
import {footTissueScene,tissueColors} from './foot-tissue-scene.js'
import './foot-tissue.css'

const layers={bone:'Bones',muscle:'Muscles',tendon:'Tendons',pad:'Pads'}
const overlays={anatomy:'Anatomy',activation:'Activation',thickness:'Thickness',pressure:'Pressure',ground:'Floor distance',clearance:'Toe clearance'}
const inspectors=new WeakMap()
const percent=x=>fmt(x*100,0)+'%'
const mm=x=>fmt(x,1)+' mm'

function legend(mode,stats){
  if(mode==='activation')return 'Low to high drive · pads show relative load'
  if(mode==='thickness')return 'Estimated cover · 25+ to 0 mm'
  if(mode==='clearance')return 'Vertex gaps · '+stats.gaps.map(x=>fmt(x,1)).join(' / ')+' mm · warm under 5 mm'
  if(mode==='pressure'&&stats.pressure)return 'Relative pressure · peak '+percent(stats.peak)
  if(mode==='anatomy')return 'Drag to orbit · scroll to zoom · click a structure'
  const source=mode==='pressure'?'No load field · showing floor distance':'Floor distance'
  return source+' · 5 to 0 mm · lowest '+mm(stats.low)
}

function range(label,value,change){
  const input=attr(h('input'),{type:'range',min:0,max:100,value,'aria-label':label})
  const output=h('output','',value+'%')
  input.oninput=()=>{
    output.textContent=input.value+'%'
    change(input.valueAsNumber)
  }
  return h('label','ft-range',label,input,output)
}

// Use a viewport overlay so the normal Feet editor, undo stack and playback
// controls remain accessible. Close and release all meshes on leaving Feet.
export function openFootTissue(ctx){
  if(inspectors.has(ctx))return inspectors.get(ctx)()
  const {body,stage}=ctx
  const state={side:ctx.side==='right'?'right':'left',mode:'anatomy',opacity:21,axis:'',cut:50,
    layers:new Set(Object.keys(layers)),selected:null,isolate:false,pivots:false}
  let scene,model,closed=false,revision=0,raf=0,version=-1,previousSide=ctx.side
  const viewport=div('ft-viewport'),note=attr(div('ft-notice'),{role:'status'})
  const side=choose('Inspect foot',[['left','Left'],['right','Right']],state.side,load)
  const closeButton=tool('X','Close foot anatomy',close)
  const pivots=pressed(button('Pivots',()=>{
    state.pivots=!state.pivots
    state.isolate=false
    refresh()
  },'Waypoints','secondary','Show native ankle, ball and toe pivots'),false)
  const heading=div('ft-row',h('h2','','Foot anatomy'),side,pivots,closeButton)
  const layerButtons=div('ft-row ft-layers')
  for(const [kind,label] of Object.entries(layers)){
    const b=pressed(button(label,()=>{
      if(state.layers.has(kind))state.layers.delete(kind)
      else state.layers.add(kind)
      if(!state.layers.has(state.selected?.kind))state.selected=null
      state.isolate=false
      refresh()
    }),true)
    b.dataset.kind=kind
    b.style.setProperty('--ft-swatch','#'+tissueColors[kind].toString(16))
    layerButtons.append(b)
  }
  const picker=select('Structure',[['','Select a structure']],'',i=>pick(i===''?null:model.parts[+i]),'ft-parts')
  const isolate=button('Isolate',()=>{
    state.isolate=!state.isolate
    if(state.isolate&&['pressure','ground','clearance'].includes(state.mode)){
      state.mode='anatomy'
      overlay.querySelector('select').value=state.mode
    }
    refresh()
  },'Focus','secondary')
  const overlay=select('Diagnostic overlay',overlays,state.mode,v=>{
    const plantar=mode=>mode==='pressure'||mode==='ground'
    if(scene&&plantar(v)!==plantar(state.mode))scene.focus(plantar(v)?'sole':'three')
    state.mode=v
    if(['pressure','ground','clearance'].includes(v))state.isolate=false
    refresh()
  })
  const skin=range('Skin',state.opacity,v=>{state.opacity=v;refresh()})
  const cut=range('Cut',state.cut,v=>{state.cut=v;refresh()})
  const axis=select('Section plane',[['','No section'],['x','Section X'],['y','Section Y'],['z','Section Z']],'',v=>{state.axis=v;refresh()})
  const cameras=div('ft-cameras',...Object.entries({three:'Reset',side:'Side',sole:'Sole',top:'Top',leg:'Leg'}).map(
    ([id,name])=>button(name,()=>{scene.focus(id);refresh()},id==='three'?'RotateCcw':'','link')))
  const scale=span('ft-scale'),description=span(''),readout=span('ft-readout')
  const credit=attr(h('a','','BodyParts3D'),{href:'./licenses/BodyParts3D.txt',target:'_blank',rel:'noopener'})
  const controls=div('ft-controls',div('ft-row',overlay,skin),layerButtons,div('ft-row',axis,cut),div('ft-row',picker,isolate),readout)
  const footer=div('ft-footer',div('ft-row',scale,description),
    h('p','','Estimated anatomy for animation · ',credit,' · © The Database Center for Life Science · CC BY 4.0'))
  viewport.append(cameras,note)
  const panel=attr(h('section','foot-tissue',heading,viewport,controls,footer),{'aria-label':'Foot anatomy'})
  panel.onkeydown=e=>{
    if(e.key==='Escape'){e.stopPropagation();close()}
  }
  const changed=new MutationObserver(check)
  function check(){
    if(ctx.stage!==stage||ctx.body!==body||ctx.tab!=='Feet'||!panel.isConnected)return close()
    if(previousSide!==ctx.side){
      previousSide=ctx.side
      if(ctx.side!=='both'&&ctx.side!==state.side)load(ctx.side)
    }
  }
  function close(){
    if(closed)return
    closed=true
    changed.disconnect()
    stage.onRender.delete(requestFrame)
    cancelAnimationFrame(raf)
    scene?.dispose()
    panel.remove()
    inspectors.delete(ctx)
  }
  function pick(part){
    state.selected=part
    if(part)state.layers.add(part.kind)
    else state.isolate=false
    refresh()
  }
  function refresh(){
    if(!model)return
    const {selected,mode}=state
    for(const b of layerButtons.children)pressed(b,state.layers.has(b.dataset.kind))
    pressed(isolate,state.isolate)
    pressed(pivots,state.pivots&&!state.isolate)
    isolate.disabled=!selected
    const list=picker.querySelector('select')
    const id=selected?String(model.parts.indexOf(selected)):''
    if(list.value!==id)list.value=id
    cut.querySelector('input').disabled=!state.axis
    const surface=!state.isolate&&['pressure','ground','clearance'].includes(mode)
    skin.querySelector('input').disabled=state.isolate||surface
    const stats=scene.paint()
    scale.hidden=mode==='anatomy'
    description.textContent=legend(mode,stats)
    if(selected){
      const drive=selected.kind==='pad'?'Load '+percent(selected.pressure):
        selected.kind==='bone'?'':'Drive '+percent(selected.activation)
      readout.textContent=[drive,'Cover '+mm(selected.thickness),'Floor '+mm(selected.ground)].filter(Boolean).join(' · ')
    }else readout.textContent=model.parts.length+' structures · '+state.side+' foot'
  }
  function render(){
    raf=0
    if(!model||closed)return
    const frame=stage.model
    const pos=stage.figure.geometry.attributes.position
    version=pos.version
    const displayed=pos.array.length===body.anchor.length?pos.array:frame.positions
    scene.update(frame,displayed,frame.digits??ctx.s.digits)
    refresh()
  }
  function requestFrame(){
    if(!raf&&model&&version!==stage.figure.geometry.attributes.position.version)raf=requestAnimationFrame(render)
  }
  async function load(id){
    const ticket=++revision
    state.side=id;state.selected=null;state.isolate=false
    for(const b of side.children)pressed(b,b.dataset.id===id)
    scene?.clear();model=null
    pivots.disabled=true
    controls.hidden=cameras.hidden=footer.hidden=true
    note.hidden=false
    note.textContent='Fitting anatomy…'
    try{
      const result=await createFootAnatomy(body,id)
      if(closed||ticket!==revision){result.dispose?.();return}
      model=result
      scene??=footTissueScene(viewport,body,state,pick)
      scene.set(model)
      const list=picker.querySelector('select')
      list.replaceChildren(list.options[0])
      for(const [kind,label] of Object.entries(layers)){
        const group=attr(h('optgroup'),{label})
        model.parts.forEach((p,i)=>{if(p.kind===kind)group.append(new Option(p.label,String(i)))})
        if(group.children.length)list.append(group)
      }
      controls.hidden=cameras.hidden=footer.hidden=false
      note.hidden=true
      pivots.disabled=false
      render()
    }catch(error){
      if(closed||ticket!==revision)return
      scene?.clear();model=null
      controls.hidden=cameras.hidden=footer.hidden=true
      note.hidden=false
      pivots.disabled=true
      note.replaceChildren(span('',error.message))
      if(!import.meta.env?.HUMANOIT_WEB_LIBRARY)
        note.append(button('Open Packages',()=>ctx.preferences('packages'),'Folder','secondary'))
      note.append(button('Retry',()=>load(id),'RefreshCw','secondary'))
    }
  }
  ctx.dom.host.parentElement.append(panel)
  inspectors.set(ctx,close)
  changed.observe(ctx.dom.editor,{childList:true})
  stage.onRender.add(requestFrame)
  closeButton.focus({preventScroll:true})
  load(state.side)
  return close
}
