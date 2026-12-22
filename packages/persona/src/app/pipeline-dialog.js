import {activePipeline,fillPipeline,previewMode,selectFillPipeline,pipelineValues,setPipelineValues} from '../studio/preview-pipelines.js'
import {previewStyle,fillChoices,setPreviewStyle} from './preview-styles.js'
import {currentQuality} from '../studio/quality.js'
import {$,attr,button,div,h,icon,info,row,select,slider,span,titleRow,toggle} from './ui.js'

export function changePreviewMode(ctx,value){
  if(previewStyle(ctx.s.look)===value)return
  ctx.edit(s=>setPreviewStyle(s.look,value),'commit',{panel:true})
}

// Both viewport surfaces use the same renderer picker. In the application
// dialog the draft belongs to the surrounding Save / Cancel transaction.
export function pipelinePicker(ctx,watch,session){
  const read=()=>session?.draft.fill??ctx.s.look
  function edit(write){
    if(!session)return ctx.edit(s=>write(s.look),'commit',{panel:true})
    const next=structuredClone(read())
    write(next)
    session.change('fill',next)
    sync()
  }
  const label='Fill render pipeline'
  const list=select(label,fillChoices,fillPipeline(read()).id,id=>edit(look=>selectFillPipeline(look,id)))
  const buttonEl=button('Settings',()=>pipelineDialog(ctx,session?{read,edit}:null),'SlidersHorizontal','secondary')
  buttonEl.setAttribute('aria-haspopup','dialog')
  const face=toggle('Anime face rig',read().animeFace===true,v=>edit(look=>{look.animeFace=v}))
  const hint=info('Switch to Full to preview this renderer and adjust its settings.')
  const field=$('select',list)
  function sync(){
    const look=read(),p=fillPipeline(look)
    if(field.value!==p.id)field.value=p.id
    const title=p.label+' settings'
    if(buttonEl.title!==title)attr(buttonEl,{title,'aria-label':title})
    face.hidden=p.id!=='anime'||!ctx.body.head
    $('input',face).checked=!!look.animeFace
    buttonEl.disabled=!session&&previewMode(look).id!=='studio'
    hint.hidden=!buttonEl.disabled
  }
  watch(sync)
  return div('pipeline-picker',titleRow(label),div('split',list,buttonEl),face,hint)
}

export function pipelineDialog(ctx,session){
  const look=session?.read()??ctx.s.look
  const p=session?fillPipeline(look):activePipeline(look)
  const values=pipelineValues(p,look),draft={...values}
  const hasFace=session?look.animeFace&&ctx.body.head:ctx.stage.figure.animeFaceActive||ctx.stage.reference?.figure.animeFaceActive
  const scatterOff=p.id==='realistic'&&currentQuality(ctx.s.look.quality)?.flags.bSubsurfaceScattering===false
  const unavailable=f=>f.requiresAnimeFace&&!hasFace
  const faceHint='Enable Anime face rig in Viewport settings → Advanced to adjust face shading.'
  const refresh=[]
  const controls={watch(fn){refresh.push(fn);fn()}}
  let live=false
  const {main,dialog,close}=ctx.modal(p.label+' settings',{cls:'pipeline-settings',onDismiss:discard})
  // The native Escape action closes a dialog without clicking a button.
  dialog.addEventListener('cancel',discard)
  dialog.addEventListener('close',discard,{once:true})
  const head=$('h2',dialog)
  head.prepend(icon(p.icon))
  function discard(){
    if(!live)return
    live=false
    ctx.stage.previewPipeline()
    ctx.guides?.paint()
  }
  function preview(){
    if(session)return
    live=true
    ctx.stage.previewPipeline({id:p.id,settings:draft})
    ctx.guides?.paint()
  }
  function field(f){
    const read=()=>draft[f.id]
    const write=value=>{
      if(read()===value)return
      draft[f.id]=value
      if(p.fields.some(other=>other.requires===f.id))for(const update of refresh)update()
      preview()
    }
    if(f.type==='boolean'){
      const box=toggle(f.label,read(),write)
      controls.watch(()=>{
        const input=$('input',box)
        input.checked=read()
        input.disabled=!!f.requires&&!draft[f.requires]
      })
      return box
    }
    if(f.type==='color'){
      const input=attr(h('input'),{type:'color','aria-label':f.label})
      const hex=span()
      input.oninput=()=>{write(input.value);hex.textContent=input.value}
      controls.watch(()=>{input.value=read();hex.textContent=read()})
      return row(f.label,div('pipeline-color',hex,input))
    }
    return slider(controls,f,read,write,unavailable(f)?{disabled:()=>true,title:()=>faceHint}:{})
  }
  function loadSettings(values){
    Object.assign(draft,values)
    for(const update of refresh)update()
    preview()
  }
  const reset=button('Reset',()=>loadSettings(pipelineValues(p)),'RotateCcw','link','Restore '+p.label+' defaults')
  function apply(){
    const changed=p.fields.some(f=>draft[f.id]!==values[f.id])
    discard()
    close()
    if(!changed)return
    if(session)session.edit(look=>setPipelineValues(look,p,draft))
    else ctx.edit(s=>setPipelineValues(s.look,p,draft))
  }
  const description=p.fields.some(unavailable)?p.description+' '+faceHint:p.description
  const fields=[]
  for(const f of p.fields){
    if(f.group){
      const preset=p.preset&&!fields.length
        ?button(p.preset.label,()=>loadSettings(p.preset.settings),'Sun','link','Preview portrait lighting, surface detail and diffusion')
        :null
      fields.push(titleRow(f.group,preset))
    }
    if(f.id==='diffusion'&&scatterOff)fields.push(info('Enable Subsurface scattering in the active quality profile to preview diffusion.'))
    fields.push(field(f))
  }
  main.append(info(description),div('pipeline-fields',fields),
    div('modal-bottom',reset,button('Cancel',close,'','secondary'),button('Apply',apply,'','primary')))
}
