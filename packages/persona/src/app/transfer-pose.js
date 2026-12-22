import {attr,button,div,info,section} from './ui.js'
import {capturePosture,copyPosture,fitPosture} from '../posing/contact-pose.js'

// One explicit in-memory clipboard. Survives opening another fitted body
// in this editor, but no copied character data enters saved projects.
export function transferPose(ctx){
  const summary=attr(info(''),{role:'status'})
  const remember=button('Copy pose',()=>{
    const clip=capturePosture(ctx.body,ctx.model,ctx.s)
    if(!clip)return ctx.notify('Copy an editable static pose, not a captured rig frame.')
    ctx.contactPose=clip
    ctx.refresh()
  },'Copy','secondary fill')
  const apply=button('Fit to this body',()=>{
    const clip=ctx.contactPose
    if(!clip)return
    if(ctx.s.poseOffsets)return ctx.notify('Clear the captured rig frame before fitting a pose.')
    ctx.edit(s=>{
      const fit=fitPosture(ctx.body,s,clip,target=>ctx.fitIdentity(false,target,{bodyStateOnly:true}))
      copyPosture(fit.state,s)
      // A transfer replaces the current pose just like choosing a preset.
      ctx.supports?.clear()
      if(clip.anchors.length)ctx.notify('Combined contact error · '+(1000*fit.residual).toFixed(1)+' mm')
    },'commit',{panel:true})
  },'Move','secondary fill')
  const clear=button('Clear copied pose',()=>{delete ctx.contactPose;ctx.refresh()},'Trash2','link')
  ctx.watch(()=>{
    const clip=ctx.contactPose
    apply.disabled=!clip
    clear.hidden=!clip
    summary.textContent=clip?'Stored: '+clip.controls.pose+' · '+(clip.anchors.map(a=>a.id.replace('_',' ')).join(', ')||'no close contacts'):
      'Copy a pose, switch bodies, then fit it here. Matches hands near the torso or thighs and feet on the floor.'
  })
  return section(ctx,'Transfer pose',[div('stack',remember,apply),summary,clear])
}
