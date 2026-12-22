import {sweep} from '../precision/solve/expression-sweep.js'
import {facePlacement,slot} from '../app/reference-data.js'
import {detect} from '../app/auto-align/detect.js'
import {createView} from '../app/auto-align/features.js'
import {autoAlign} from '../app/auto-align/index.js'
import {fitBrows} from '../app/auto-align/fit-brows.js'
import {fitColors} from '../app/appearance/solve.js'
import {fitLight} from '../app/appearance/fit-light.js'
import {fitPortraitLips} from '../lips/portrait.js'
import {inheritSource} from '../studio/material-slots.js'

const stages=['skin','complexion','eyes','brows','lighting','lips','lip-shape']
function reference(state,imageId,imageUrl){
  const {head,previews}=state.nodes
  if(!state.started||state.paused||!['ready','working','error'].includes(head.status)||
    !['approved','done'].includes(previews.status))throw Error('Finish the previews and resume the Head node first.')
  const {outputs}=previews
  const id=imageId??outputs['face-front']
  const approved=['face-front','hair-front'].some(key=>outputs[key]===id)
  const supplied=Object.values(state.nodes).some(node=>node.messages.some(m=>m.role==='user'&&m.images.includes(id)))
  if(!id||!Object.hasOwn(state.images,id)||!approved&&(!supplied||Object.values(outputs).includes(id)))
    throw Error('Choose a front portrait from your messages or the approved face or hair previews.')
  const url=imageUrl(id)
  if(!url?.startsWith('blob:'))throw Error('This local portrait is unavailable. Check the selected image.')
  return url
}

function changed(before,after){
  return Object.fromEntries(Object.entries(after).filter(([k,v])=>JSON.stringify(v)!==JSON.stringify(before[k])))
}

// Work against a neutral copy. The live editor owns the render buffers and
// the outer task, while Auto Align's internal edits only touch this copy.
async function solve(ctx,stage,image,signal,step){
  const base=ctx.snapshot()
  base.head.expression={}
  base.head.rawExpression={}
  if(base.head.teeth)delete base.head.teeth.jawOpen
  Object.assign(base.look,{hair:'none',showHair:false,shade:'studio',renderStyle:'realistic'})
  const item=facePlacement(),key=slot('Front',true),layer=document.createElement('div')
  layer.append(image)
  base.attachments[key]=item
  const pair={angle:'Front',key,item:()=>item,layer}
  const local=Object.assign(Object.create(ctx),{
    s:base,loading:false,snapshot:()=>structuredClone(base),
    task:(_label,run)=>run(),edit:write=>write(base),notify(){},draw(){}
  })
  await step('Reading front portrait')
  const data=await detect(image,true)
  signal.throwIfAborted()
  if(data.error)throw Error(data.error+'. Use a clear portrait of one person.')
  const [a,b,nose]=[33,263,1].map(i=>data.points[i])
  if(!a?.confidence||!b?.confidence||!nose?.confidence||
    !(Math.abs(nose.x-(a.x+b.x)/2)<.25*Math.abs(a.x-b.x)))
    throw Error('Use a front portrait with both eyes and the nose visible.')

  if(stage==='eyes'){
    const result=await autoAlign(local,[pair],true,'eyes',undefined,{
      temporaryPhotos:true,guard:()=>signal.throwIfAborted(),onProgress:step
    })
    if(!result?.message)throw Error('Unable to fit eyes. Check the front portrait.')
    if(!result.results.some(row=>row.changed))return {message:result.message}
    const {values,anatomy}=base.head
    return {head:changed(ctx.s.head,{values,anatomy}),message:result.message}
  }
  if(stage==='lips'||stage==='lip-shape'){
    await step('Tracing lip contours')
    const {info,look,head}=await fitPortraitLips(local,image,{shape:stage==='lip-shape',signal,
      progress:text=>{ctx.dom.busy.textContent=text+' · Esc to cancel'}})
    if(info.skipped)return {message:info.warning}
    if(stage==='lip-shape'){
      if(info.checkContact||!Number.isFinite(info.after)||!(info.after<info.before))
        return {message:info.warning||'Check the lip trace and contact in Fit lips.'}
      const patch=changed(base.head,{values:head.values??base.head.values,anatomy:head.anatomy??base.head.anatomy})
      await step('Checking lip form through blink, smile and open jaw')
      const {triangles,anchor,head:rig}=ctx.body
      const motion=sweep(triangles,h=>rig.apply({positions:anchor},h).head.anchor,base.head,{...base.head,...patch})
      if(motion.flags.length)return {message:'Lip shape failed motion checks. Inspect the contact line and teeth.'}
      return {head:patch,
        message:'Lip shape error '+info.before.toFixed(2)+' → '+info.after.toFixed(2)+'. Check seam, profile and expressions.'}
    }
    return {look:changed(base.look,look),message:'Fitted lip surface. '+(info.warning||'Check the corners and contact line.')}
  }

  const view=createView(local,pair,data,true,'photo')
  if(!view)throw Error('Too few landmarks. Use a clear, centered front portrait.')
  Object.assign(item,view.measure(ctx.fitIdentity(false,base),'photo').placement)
  const {state,info}=stage==='brows'?await fitBrows(ctx,base,data,step):
    stage==='lighting'?await fitLight(ctx,base,pair,data,step,true):
      await fitColors(ctx,base,pair,data,step,stage==='complexion')
  if(!info.changed)return {message:info.reason}
  const head=stage==='brows'?changed(base.head,{anatomy:state.head.anatomy}):{}
  const look=changed(base.look,state.look)
  const score=Number.isFinite(info.start)&&Number.isFinite(info.end)?
    ' Fit error '+info.start.toFixed(2)+' → '+info.end.toFixed(2)+'.':''
  const review=info.obscured?' Check the obscured '+info.obscured+' brow.':''
  return {look,head,message:'Fitted '+stage+'.'+score+review}
}

export async function fitPortrait({ctx,state,imageUrl,imageId,stage,signal,onProgress}){
  if(!stages.includes(stage))throw Error('Choose a portrait fitting stage.')
  const url=reference(state,imageId,imageUrl)
  const {s,origin}=ctx
  if(s.engine!=='epic'||s.rig||!s.head||!ctx.body.head)throw Error('Open an editable, unrigged MetaHuman face.')
  if(['skin','complexion','lips','lip-shape'].includes(stage)&&!inheritSource(s.look))
    throw Error('Enable material inheritance to fit the portrait surface.')
  const baseline=JSON.stringify(s)
  function guard(){
    signal.throwIfAborted()
    if(ctx.loading||ctx.pending||ctx.comparing||ctx.motion.active||ctx.motion.dynamic)
      throw Error('Finish editing, stop playback and close Compare before fitting.')
    if(ctx.s!==s||ctx.origin!==origin||JSON.stringify(s)!==baseline)
      throw Error('The project changed during fitting. Check the character before retrying.')
  }
  guard()
  const image=new Image()
  image.src=url
  await image.decode().catch(()=>{throw Error('Cannot open the selected portrait.')})
  guard()

  const cancel=new AbortController()
  signal=AbortSignal.any([signal,cancel.signal])
  let last
  async function step(text){
    signal.throwIfAborted()
    ctx.dom.busy.textContent=text+' · Esc to cancel'
    if(last===undefined||performance.now()-last>750){
      last=performance.now()
      await onProgress?.(text)
    }
    await new Promise(resolve=>setTimeout(resolve,0))
    signal.throwIfAborted()
  }
  const result=await ctx.task('Fitting '+stage+'…',async()=>{
    function escape(event){
      if(event.key==='Escape'){event.stopImmediatePropagation();cancel.abort()}
    }
    window.addEventListener('keydown',escape,{capture:true})
    try{return await solve(ctx,stage,image,signal,step)}
    catch(error){return {error}}
    finally{
      window.removeEventListener('keydown',escape,{capture:true})
      ctx.draw()
      ctx.stage.render()
    }
  })
  guard()
  if(!result||result.error){
    const message=result?.error?.message
    if(message&&/^(Use |Choose |Align |Enable |Unable |Too |Crop |No clear )/.test(message)&&!/[/:]/.test(message))
      throw Error(message.slice(0,300))
    throw Error('Unable to fit '+stage+'. Check the front portrait and Studio materials.')
  }
  const {head={},look={},message}=result
  if(!Object.keys(head).length&&!Object.keys(look).length)
    return 'Unchanged · '+(message||'No reliable improvement.')
  let applied=false
  ctx.edit(current=>{
    Object.assign(current.head,head)
    Object.assign(current.look,look)
    applied=true
  },'commit',{panel:true,resetFit:stage==='eyes'||stage==='lip-shape'})
  if(!applied||ctx.s!==s)throw Error('Could not apply the portrait fit. Check editor warnings.')
  return (stage==='eyes'?message:message+' Undo to restore.').slice(0,500)
}
