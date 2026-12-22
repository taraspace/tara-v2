import {curlPanel} from './curl-panel.js'
import {button,info,readFile,section,slider,span} from '../app/ui.js'
import {fitFields,fitShape} from './fit-shape.js'
import {previewShape} from './lock-shape.js'
import {boxButton} from './fit-box.js'
import {commitShape} from './shape-stroke.js'

// Preview on the existing motion texture during a drag. Only the release
// refits followers, settles contacts and creates a history checkpoint.
export function fitTools(ctx,ui,area,signal){
  const {stage}=ctx,studio=stage.figure.studio,groom=ctx.s.look.groom
  const status=span('hint')
  const playing=()=>stage.model?.preview||stage.model?.hairPlayback
  const ready=()=>!signal.aborted&&!ctx.loading&&ctx.s.look.groom===groom&&
    studio.view&&studio.root.visible&&!studio.source?.visible&&!playing()
  let drag=null,pointer
  function reset(){
    if(!drag)return
    const {view}=drag
    drag=null
    if(view===studio.view&&!playing())studio.stop()
    studio.brush(false)
    stage.render()
  }
  function apply(values,phase){
    if(!ready()){reset();return}
    try{
      const stroke=fitShape(studio.styled,values,ui)
      if(phase==='drag'){
        if(!drag){
          studio.stop()
          studio.brush(true)
          drag={view:studio.view}
        }
        drag.values=values
        previewShape(studio,stroke)
        stage.render()
        return
      }
      if(phase==='end'&&(!drag||drag.view!==studio.view))return reset()
      reset()
      if(!stroke){
        if(Object.values(values).some(Boolean))ctx.notify('No movement in this selection. Check Section and Lock group.')
        return
      }
      ctx.edit(s=>{commitShape(s.look.groom,stroke);studio.refresh()},'commit',{scene:false})
      if(ctx.motion.active)ctx.motion.refresh()
    }catch(error){reset();ctx.error(error)}
  }
  const fields=fitFields.map(([key,label,min,max,unit])=>slider(ctx,{label,min,max,unit},
    ()=>drag?.values?.[key]??0,(v,phase)=>apply({[key]:v},phase),{disabled:()=>!ready()}))
  const load=button('Apply fit file',async()=>{
    try{
      const file=await readFile('.json')
      if(!file||!ready())return
      if(file.size>8192)throw Error('Choose a small JSON object of shape adjustments.')
      apply(JSON.parse(await file.text()),'commit')
    }catch(e){if(!signal.aborted)ctx.error(e)}
  },'Upload','secondary fill')
  ctx.watch(()=>{
    load.disabled=!ready()
    const zones=studio.styled?.zones
    let count=0
    for(let i=0;i<(zones?.length??0);i++)
      if((!ui.zone||zones[i]===ui.zone)&&(!ui.guideFilter||ui.guideFilter.has(i)))count++
    status.textContent=count+' guides'
  })
  const box=section(ctx,'Fit silhouette',[
    boxButton(ctx,signal,apply),
    info('In front view, drag around the target hair in the aligned photo to estimate width, crown and ends. Use All guides for the whole cut.'),
    info('Adjust the current shape by section or lock group. Release to fit and reset the slider. Esc cancels a drag.'),
    ...fields,load
  ],false,status)
  area.append(box,curlPanel(ctx,ui,ready))
  window.addEventListener('keydown',e=>{
    if(!drag||e.key!=='Escape')return
    e.preventDefault()
    e.stopPropagation()
    reset()
    if(pointer?.target.hasPointerCapture(pointer.pointerId))pointer.target.releasePointerCapture(pointer.pointerId)
    ctx.refresh()
  },{capture:true,signal})
  box.addEventListener('gotpointercapture',event=>{pointer=event},{signal})
  box.addEventListener('lostpointercapture',()=>{pointer=null},{signal})
  box.addEventListener('pointercancel',reset,{capture:true,signal})
  signal.addEventListener('abort',reset,{once:true})
}
