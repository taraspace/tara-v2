import {writeDNA} from '../epic/package-writer.js'
import {loadRoutine} from '../motion/routines.js'
import {getAsset,saveAsset,normalizeProject} from '../app/storage.js'
import {checkRig,neutralState,detachRig,modes,rigSignature} from './schema.js'
import {fittedShapes,decodeShapes,transientShapes} from './morphs.js'
import {loadClip} from '../motion/clip.js'
import {glb,posedRig} from '../studio/rig-export.js'
import {joinRig} from './combined.js'
import {withBakedHair} from '../hair-studio/bake.js'

function progress(ctx){
  let tick=0
  return async label=>{
    ctx.dom.busy.textContent=label
    if(performance.now()-tick>65){await new Promise(resolve=>setTimeout(resolve,8));tick=performance.now()}
  }
}
async function attach(s,key,bytes,name){
  s.attachments[key]=await saveAsset(bytes,name,{bytes:bytes.byteLength})
}
export async function buildRig(ctx,mode){
  if(!modes.includes(mode)||ctx.s.engine!=='epic')throw Error('Choose a supported character rig.')
  const step=progress(ctx)
  ctx.motion.stop()
  const s=detachRig(ctx.snapshot())
  const neutral=neutralState(s),b=ctx.runtime.root
  try{
    const m=ctx.fitIdentity(false,neutral)
    const rig=joinRig(posedRig(b,m),b,m,neutral.head)
    rig.skeleton.dispose()
    const version=import.meta.env?.HUMANOIT_PROFILE_ONLY?2:1
    if(version===1){
      await step('Calibrating the neutral body…')
      await attach(s,'rigBody',await writeDNA(b,'body',m,neutral),'body.dna')
      await step('Calibrating the face…')
      await attach(s,'rigFace',await writeDNA(b,'face',m,neutral),'face.dna')
    }
    if(mode==='shapes'){
      const bytes=await fittedShapes(b.head,neutral.head,(i,n)=>step('Fitting expressions · '+i+' / '+n))
      await attach(s,'rigShapes',bytes,'expressions.ark.gz')
    }
    await step('Saving rig data…')
    s.rig={version,mode,signature:await rigSignature({...s,rig:{version,mode}}),
      options:{multi:!!ctx.rigMulti,reel:false,clip:null}}
    // The same validation path used on reopen catches nonportable recipes.
    await checkRig(normalizeProject(s,ctx.library),getAsset)
  }finally{ctx.draw();ctx.repaint()}
  await ctx.replace(s,{fit:false,keep:true,id:ctx.saveId,tab:'Pose',sub:'Rigging'})
  ctx.notify('Rig ready · '+(mode==='shapes'?'1,185 joints and 51 expressions':'1,185 joints'))
}
export async function removeRig(ctx){
  const doc=detachRig(ctx.snapshot())
  await ctx.replace(doc,{fit:false,keep:true,id:ctx.saveId})
  ctx.notify('Rig removed. Shape editing is available again.')
}
// Fit the face directly for a game export without creating DNA files,
// locking the editor or replacing the user's existing animation rig.
export async function exportGame(ctx,name,onGarments,options){
  if(ctx.s.engine!=='epic')throw Error('Choose an editable character for game export.')
  const state=neutralState(ctx.snapshot()),step=progress(ctx)
  try{
    await step('Preparing the game skeleton…')
    const m=ctx.fitIdentity(false,state)
    const shapes=await transientShapes(ctx.runtime.root.head,state.head,
      (i,n)=>step('Fitting expressions · '+i+' / '+n))
    ctx.stage.update(m,{...state.look,shade:'studio'},false)
    return await withBakedHair(ctx,()=>glb(ctx.stage,name,ctx.resolution||2048,
      {state,shapes,game:options||true,lod:options?.lod,progress:step},{onGarments}))
  }finally{ctx.draw();ctx.repaint()}
}
export async function exportAnimation(ctx,name,onGarments){
  const s=ctx.snapshot()
  if(!s.rig)throw Error('Build a rig in Pose → Rigging first.')
  await checkRig(s,getAsset)
  const state=neutralState(s),step=progress(ctx)
  await step('Reading the fitted rig…')
  const shapes=s.attachments.rigShapes?decodeShapes(await getAsset(s.attachments.rigShapes.id)):null
  const source=s.rig.options?.clip
  const motion=source?.id?{clip:await loadClip(source.id),start:source.start,end:source.end}:null
  try{
    const m=ctx.fitIdentity(false,state)
    ctx.stage.update(m,{...s.look,shade:'studio'},false)
    return await withBakedHair(ctx,()=>glb(ctx.stage,name,ctx.resolution||2048,
      {state,shapes,motion,multi:s.rig.options?.multi,reel:s.rig.options?.reel,progress:step},{onGarments}))
  }finally{ctx.draw();ctx.repaint()}
}

// Voice bakes target the fitted neutral head. A temporary export rig keeps
// the user's authored pose, rig settings and existing attachments intact.
export async function exportVoice(ctx,name,clip){
  const state=neutralState(ctx.snapshot()),step=progress(ctx)
  const fps=clip.length<=109?50:30
  const speechBody=await loadRoutine('quiet'),voice=clip
  clip={...voice,body:true,planted:true,sampler(options){
    const face=voice.sampler(),stand=speechBody.sampler(options)
    return t=>({...stand(t),raw:face(t).raw})
  }}
  try{
    const m=ctx.fitIdentity(false,state)
    ctx.stage.update(m,{...state.look,shade:'studio'},false)
    return await withBakedHair(ctx,()=>glb(ctx.stage,name,ctx.resolution||2048,
      {state,motion:{clip,fps},multi:true,progress:step}))
  }finally{ctx.draw();ctx.repaint()}
}
