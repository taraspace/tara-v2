import {preference} from '../app/preferences.js'
import {saveAsset} from '../app/storage.js'
import {settings} from '../hair-studio/curves.js'
import {rootHold} from '../hair-studio/flow.js'
import {encodeAsset,fitDefaults} from '../hair-studio/import.js'
import {setHairStyle} from '../hair-studio/library.js'
import {fitSafeHair} from '../hair-studio/safe-hair.js'
import {hairRequest} from '../hair-studio/service.js'
import {cutBounds} from '../hair-studio/trim.js'
import {companionEnabled} from '../platform/companion.js'
import {reference} from './generation.js'

const connection='Open Hair → Hairstyle → Generate and connect the local hair service.'
const setup='SAFE-Hair is unavailable. Review setup and terms in Hair → Hairstyle → Generate.'

// Only the installed local solver can receive this portrait. Avoid copying
// provider errors, task IDs or paths into the shared wizard conversation.
async function request(route,body,signal){
  try{return await hairRequest(route,body,signal)}
  catch(error){
    signal.throwIfAborted()
    if(error.message.startsWith('A SAFE-Hair solve is already running'))throw Error('Wait for the other local SAFE-Hair job to finish.')
    throw Error(route==='status'?connection:'Local SAFE-Hair failed. Check Hair → Generate and use a clear, front-facing portrait with the hair fully visible.')
  }
}

function wait(signal){
  signal.throwIfAborted()
  return new Promise((resolve,reject)=>{
    const abort=()=>{clearTimeout(timer);reject(signal.reason)}
    const timer=setTimeout(()=>{signal.removeEventListener('abort',abort);resolve()},1600)
    signal.addEventListener('abort',abort,{once:true})
  })
}

// Match the Hair Studio portrait recipe. Keep the measured pigments when
// supported and preserve the optional edge as a reversible trim suggestion.
function portrait({buffer,edge},radius){
  const {data,color,mapping,pigment}=fitSafeHair(buffer,radius)
  const groom={...settings('custom'),fit:{...fitDefaults,follow:false},strandOnly:true,pending:false,
    density:20000,clump:0,frizz:0,hold:rootHold(data.fibers),renderMode:'strands',width:120,...pigment?.groom}
  if(Number.isFinite(edge)){
    const {min,max}=cutBounds(data)
    const height=Math.round(edge*mapping.scaleY+mapping.originY)
    if(height>min&&height<=max)groom.edgeHeight=height
  }
  return {groom,color:pigment?.color??color,bytes:encodeAsset(data)}
}

export async function fitHair({ctx,state,imageUrl,signal,onProgress}){
  if(!state.allowHair)throw Error('Enable internal research hair in the Hair node before fitting.')
  const {hair,previews}=state.nodes,id=previews.outputs['hair-front']
  if(!state.started||state.paused||!['ready','working','error'].includes(hair.status)||
    !['done','approved'].includes(previews.status)||!id||!Object.hasOwn(state.images,id))
    throw Error('Finish the styled front portrait in Preview assets and resume the Hair node.')
  const {s,origin}=ctx,studio=ctx.stage?.figure?.studio
  if(s.engine!=='epic'||!studio)throw Error('Open a MetaHuman character before fitting hair.')
  const key=()=>JSON.stringify([s.look.hair,s.look.groom,s.look.hairColor,s.look.showHair,s.attachments.groom?.id])
  const previous=key()
  const timeout=AbortSignal.timeout(21*60_000)
  signal=signal?AbortSignal.any([signal,timeout]):timeout
  function check(){
    signal.throwIfAborted()
    if(preference('hideResearchHair'))throw Error('Research-only hair is hidden in Settings → Export → Asset use. Choose a library hairstyle.')
    if(ctx.s!==s||ctx.origin!==origin||ctx.stage.figure.studio!==studio||previous!==key())
      throw Error('The active project or hairstyle changed. Check your character and request the fit again.')
    if(ctx.loading||ctx.hairPreview||ctx.pending||ctx.comparing||ctx.motion?.active||ctx.motion?.dynamic||
      ctx.clothing?.baking||ctx.clothing?.hasDraft()||document.querySelector('dialog[open]:not(.hw-root)'))
      throw Error('Finish the open edit or dialog and pause playback before applying the local hairstyle.')
  }
  check()
  if(!companionEnabled('hair'))throw Error(connection)
  const status=await request('status',undefined,signal)
  if(!status?.safeHair)throw Error(setup)
  const image=await reference(imageUrl(id),16*1024*1024).catch(()=>{throw Error('Cannot read the styled front portrait. Check Preview assets.')})
  await onProgress?.('Fitting the portrait locally · SAFE-Hair · internal noncommercial research only')
  check()
  const {task}=await request('safe-start',{image},signal)
  if(typeof task!=='string'||!task)throw Error('Missing local SAFE-Hair task. Check Hair → Generate.')
  const query={task}
  if(status.safeHairSetup?.pigment===1)query.pigment=1
  let result,last
  for(;;){
    signal.throwIfAborted()
    result=await request('safe-poll',query,signal)
    if(result?.buffer instanceof ArrayBuffer)break
    if(typeof result?.stage!=='string')throw Error('Invalid local hair job. Check Hair → Generate.')
    const iteration=result.stage==='fit'&&Number.isInteger(result.iteration)?result.iteration:null
    if(iteration!==null&&iteration!==last)await onProgress?.('SAFE-Hair · fitting strands · '+iteration+' / 500')
    last=iteration
    await wait(signal)
  }
  await onProgress?.('Binding strands to the scalp…')
  check()
  let style
  try{style=portrait(result,studio.scalpRadius)}
  catch{throw Error('Cannot fit the local strands. Check the portrait and active head in Hair → Generate.')}
  const name='Wizard portrait'
  const item=await saveAsset(style.bytes,name).catch(()=>{throw Error('Cannot store hair. Check browser storage space.')})
  // Take the latest snapshot after the solve, preserving parallel edits
  // elsewhere on this character. Never change headwear to reveal the cut.
  check()
  const next=ctx.snapshot()
  setHairStyle(next,{groom:style.groom,color:style.color,item,name})
  next.look.head=s.look.head
  const applied=await ctx.task('Applying portrait hair…',()=>ctx.replace(next,{fit:false,keep:true,id:ctx.saveId}))
  if(!applied)throw Error('Could not apply the fitted hairstyle. Check editor warnings.')
  return 'SAFE-Hair applied for internal noncommercial research. Check the profile, roots and collar in the editor.'
}
