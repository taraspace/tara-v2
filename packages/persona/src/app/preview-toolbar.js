import {views,crops} from '../studio/view.js'
import {routines} from '../motion/routines.js'
import {controlFinder} from './control-finder.js'
import {referenceBoard} from './reference-board.js'
import {activePipeline} from '../studio/preview-pipelines.js'
import {previewStyle,previewStyles} from './preview-styles.js'
import {changePreviewMode,pipelineDialog} from './pipeline-dialog.js'
import {$,attr,button,choose,div,icon,pressed,select,span,tool} from './ui.js'

/**
 * A mode owns its camera and contributes controls to the shared viewport.
 * @typedef {object} PreviewMode
 * @property {HTMLElement[]} navigation Angle controls in the top bar.
 * @property {HTMLElement[]} actions Tools beside Fit.
 * @property {HTMLElement} [strip] Additional controls above the bottom bar.
 * @property {(factor:number)=>void} zoom
 * @property {()=>void} fit
 * @property {number|null} scale Null when visible cells have different zooms.
 * @property {(target:Element)=>{element:HTMLElement,camera:import('three').Camera}|undefined} surface
 * @property {boolean} [locked] True while marking points on a photo.
 * @property {()=>void} [update]
 * @property {(event:KeyboardEvent)=>boolean} [shortcut]
 * @property {(preserve:boolean)=>void} [onToolChange]
 */

/** @returns {PreviewMode} */
function studioPreview(ctx,host){
  const angle=select('Camera angle',views,'front',key=>{ctx.view.orient(key);ctx.updateView()},'flat')
  const name=span('camera-label','Front')
  const view=div('cam-selector',icon('Box',16),name,icon('ChevronDown',13),angle)
  const crop=select('Focus area',crops,'full',id=>ctx.focus(id),'flat')
  const area=span('crop-label','Full body')
  const focus=div('cam-selector crop',area,icon('ChevronDown',13),crop)
  const angles=new Map(Object.entries(views).map(([id,label])=>[label,id]))
  const angleSelect=$('select',angle),cropSelect=$('select',crop)
  const spin=tool('Rotate3D','Turntable (Space)',()=>{ctx.view.turntable();ctx.updateView()},'puck')
  return {
    navigation:[view,span('vline'),focus],actions:[spin],
    zoom:factor=>ctx.view.zoom(factor),fit:()=>ctx.focus('full'),
    get scale(){return ctx.stage.baseDistance/ctx.stage.orbit.getDistance()},
    surface(target){
      if(host.contains(target))return {element:host,camera:ctx.stage.camera}
    },
    shortcut(e){
      if(e.repeat||e.target.matches('input'))return false
      if(ctx.tab==='Face'&&ctx.sub==='Transform'&&!ctx.s.rig&&!e.shiftKey&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&!ctx.pending){
        const mode=new Map([['q','screen'],['w','move'],['e','rotate'],['r','scale']]).get(e.key.toLowerCase())
        if(mode){
          e.preventDefault()
          ctx.faceTool=mode;ctx.panel(true);ctx.repaint()
          return true
        }
      }
      if(ctx.guides?.pose.shortcut(e.key.toLowerCase()))return true
      if(e.key==='5')ctx.toggleProjection()
      else if(/^(Digit|Numpad)[137]$/.test(e.code)){
        const angles={1:['front','back'],3:['right','left'],7:['top','bottom']}
        ctx.view.orient(angles[e.code.at(-1)][Number(e.shiftKey)])
      }else if(e.key===' '&&!e.target.closest('button,summary,a')){
        e.preventDefault()
        if(ctx.tab==='Animation'||ctx.tab==='Dynamics'&&ctx.motion.active||ctx.tab==='Feet'&&ctx.motion.feet&&ctx.motion.active||ctx.tab==='Pose'&&ctx.sub==='Motion')ctx.motion.play()
        else spin.click()
      }else return false
      return true
    },
    update(){
      const c=ctx.view.name(),id=angles.get(c)||'',label=crops[ctx.crop]||crops.full
      if(name.textContent!==c)name.textContent=c
      if(angleSelect.value!==id)angleSelect.value=id
      if(area.textContent!==label)area.textContent=label
      if(cropSelect.value!==ctx.crop)cropSelect.value=ctx.crop
      pressed(spin,ctx.view.spin)
    }
  }
}

export function previewToolbar(ctx,stage,viewport,host,rack){
  const studio=studioPreview(ctx,host)
  const references=referenceBoard(ctx,stage,viewport,mount)
  /** @returns {PreviewMode} */
  const current=()=>references.active?references:studio
  const finder=controlFinder(ctx,viewport,target=>current().surface(target))
  viewport.append(finder.dot,finder.menu)
  function fit(){
    finder.close()
    const view=current()
    if(!view.locked)view.fit()
  }
  function zoom(factor){
    finder.close()
    const view=current()
    if(!view.locked)view.zoom(factor)
  }
  const minus=tool('Minus','Zoom out',()=>zoom(1/1.18))
  const plus=tool('Plus','Zoom in',()=>zoom(1.18))
  const readout=button('100%',fit,'','zoom-readout','Fit view')
  const percent=$('span',readout)
  const frame=tool('Scan','Fit view (F)',fit,'puck fit')
  const style=()=>previewStyle(ctx.s.look)
  const changeStyle=id=>changePreviewMode(ctx,id)
  const settings=attr(tool('SlidersHorizontal','Pipeline settings',()=>pipelineDialog(ctx),'pipeline-button'),{'aria-haspopup':'dialog'})
  const mat=choose('Viewport mode',previewStyles,style(),changeStyle,'material floating')
  const buttons=Array.from(mat.children)
  const compact=select('Preview mode',previewStyles,style(),changeStyle,'material-select')
  const picker=$('select',compact)
  mat.append(compact)
  const toggle=attr(button('References',references.openOrClose,'Image','ref-toggle'),{'aria-label':'References'})
  const dynamic=attr(button('Dynamic',event=>{
    if(event.shiftKey)ctx.motion.startRoutine(ctx.motion.dynamic?ctx.motion.time:0,{rebuild:true})
    else if(ctx.motion.dynamic)ctx.motion.cancelPreview()
    else ctx.motion.startRoutine()
  },'Activity','dynamic-toggle'),{'aria-label':'Dynamic'})
  const actions=div('floating preview-actions')
  const bar=div('stage-bottom pg-scene-foot',div('floating zoom',minus,readout,plus),finder.toggle,mat,settings,dynamic,toggle,actions)
  stage.append(bar)
  let mounted
  function mount(){
    const view=current()
    if(mounted===view)return
    finder.close()
    mounted?.strip?.remove()
    for(const node of mounted?.navigation||[])node.remove()
    rack.append(...view.navigation)
    actions.replaceChildren(...view.actions,frame)
    if(view.strip)bar.before(view.strip)
    pressed(toggle,references.active)
    toggle.title=references.active?'Close references':'Compare with reference images'
    mounted=view
  }
  mount()
  function update(){
    const view=current()
    view.update?.()
    const hidden=ctx.tab!=='Body'||ctx.s.engine!=='epic'||!!ctx.comparing||references.active
    if(dynamic.hidden!==hidden)dynamic.hidden=hidden
    pressed(dynamic,ctx.motion.dynamic)
    const preparing=ctx.motion.dynamic&&ctx.motion.loading
    const live=ctx.motion.provisional
    const caption=live?'Dynamic · Live':preparing?'Preparing…':'Dynamic'
    if(dynamic.lastElementChild.textContent!==caption)dynamic.lastElementChild.textContent=caption
    const busy=String(preparing||live)
    if(dynamic.getAttribute('aria-busy')!==busy)dynamic.setAttribute('aria-busy',busy)
    let tip=live?'Playing live while the final motion bakes · Click to cancel':ctx.motion.dynamic?(ctx.motion.loading?'Loading… Click to cancel':'Stop dynamic preview (Esc)'):
      'Play '+routines[ctx.motion.template].label+' · 5 s loop · Change routine in Settings → Playback'
    tip+=' · Shift-click to rebake'
    const cloth=ctx.motion.clothStats
    if(cloth)tip+=' · NeDO · '+cloth.device+' · '+(cloth.cached?'Cached':cloth.seconds+' s')
    if(dynamic.title!==tip)dynamic.title=tip
    if(ctx.eyes.quick.disabled!==ctx.motion.dynamic)ctx.eyes.quick.disabled=ctx.motion.dynamic
    const scale=view.scale
    const label=scale==null?'Mixed':Math.round(scale*100)+'%'
    if(percent.textContent!==label)percent.textContent=label
    if(frame.disabled!==!!view.locked){
      for(const b of [minus,plus,readout,frame,finder.toggle])b.disabled=!!view.locked
    }
  }
  function sync(){
    references.sync()
    const active=style()
    for(const b of buttons)pressed(b,b.dataset.id===active)
    if(picker.value!==active)picker.value=active
    const title=activePipeline(ctx.s.look).label+' settings'
    if(settings.title!==title)attr(settings,{title,'aria-label':title})
  }
  function shortcut(e){
    const key=e.key.toLowerCase(),view=current()
    if(e.altKey||e.target.matches('input:not([type=range]),textarea,select,[contenteditable]'))return false
    if(!view.locked&&(key==='i'||key==='escape'&&finder.active)){
      if(!e.repeat)finder.change()
      return true
    }
    if(key==='f'){if(!e.repeat)fit();return true}
    if(key==='tab'&&!e.shiftKey&&(e.target===document.body||e.target.nodeName==='CANVAS')){
      e.preventDefault()
      if(!e.repeat)ctx.maximize()
      return true
    }
    if(view.shortcut?.(e)){
      finder.close()
      return true
    }
    return false
  }
  function toolChanged(preserve=false){
    current().onToolChange?.(preserve)
  }
  return {bar,finder,references,update,sync,shortcut,toolChanged}
}
