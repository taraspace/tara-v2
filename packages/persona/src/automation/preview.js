import {fillPipeline,fillPipelines,pipelineValues,previewMode,selectFillPipeline,selectPreviewMode,setPipelineValues} from '../studio/preview-pipelines.js'
import {CommandError} from './errors.js'

export function readPreview(ctx){
  const {look}=ctx.s
  return {
    mode:previewMode(look).id,renderStyle:fillPipeline(look).id,
    animeFace:look.animeFace===true,animeFaceAvailable:!!ctx.body.head,
    animeFaceActive:!!ctx.stage.figure.animeFaceActive,
    settings:Object.fromEntries(fillPipelines.map(p=>[p.id,pipelineValues(p,look)]))
  }
}

export function setPreview(ctx,{mode,renderStyle,animeFace,settings={},expected}){
  const before=readPreview(ctx)
  if(expected&&(
    ['mode','renderStyle','animeFace','animeFaceAvailable','animeFaceActive'].some(k=>expected[k]!==before[k])||
    fillPipelines.some(p=>p.fields.some(f=>expected.settings[p.id][f.id]!==before.settings[p.id][f.id]))
  ))
    throw new CommandError('Preview changed. Read humanoit_get_preview again before editing.')
  const pipeline=fillPipelines.find(p=>p.id===renderStyle)
  const face=animeFace??before.animeFace
  if(animeFace!==undefined&&(renderStyle!=='anime'||!before.animeFaceAvailable))
    throw new CommandError('The Anime face rig requires Anime fill and a supported head.')
  const values=before.settings[renderStyle]
  for(const [id,value] of Object.entries(settings)){
    const field=pipeline.fields.find(f=>f.id===id)
    if(!field)throw new CommandError('Unknown '+pipeline.label+' setting: '+id)
    if(field.requiresAnimeFace&&!(face&&before.animeFaceAvailable))
      throw new CommandError('Enable the Anime face rig before adjusting face shading.')
    if(field.type==='boolean'){
      if(typeof value!=='boolean')throw new CommandError('Expected a boolean for '+id+'.')
      continue
    }
    const steps=(value-field.min)/field.step
    if(Math.abs(steps-Math.round(steps))>1e-7)
      throw new CommandError('Invalid step for '+id+'. Use increments of '+field.step+'.')
  }
  const changed=Object.keys(settings).some(id=>settings[id]!==values[id])
  if(!changed&&before.mode===mode&&before.renderStyle===renderStyle&&before.animeFace===face)return before

  const state=ctx.s
  ctx.edit(({look})=>{
    selectPreviewMode(look,mode)
    selectFillPipeline(look,renderStyle)
    if(animeFace!==undefined)look.animeFace=animeFace
    if(changed)setPipelineValues(look,pipeline,{...values,...settings})
  },'commit',{panel:true})
  if(ctx.s!==state)throw new CommandError('Editor rejected the preview. Inspect before retrying.')
  return readPreview(ctx)
}
