import {CommandError} from './errors.js'
import {availablePins,readPins} from '../conform/scan-pins.js'
import {commands} from './fit-protocol.js'

const previews=new WeakMap()
export function cleanup(ctx){previews.delete(ctx)}

function check(ctx,item,store,signal){
  signal.throwIfAborted()
  if(item.origin!==ctx.origin||item.folder!==store.id||item.state!==ctx.s||item.snapshot!==JSON.stringify(ctx.snapshot())){
    cleanup(ctx)
    throw new CommandError('The character or Projects folder changed. Run the fit again.')
  }
}

async function fit(ctx,args,store,signal,progress){
  cleanup(ctx)
  const {file,axis='auto',units='auto',heightCm=0,turn=0,variant='combined',fitFace=variant==='combined'}=args
  if(variant==='body'&&fitFace)throw new CommandError('Choose combined to fit the face.')
  const item={origin:ctx.origin,folder:store.id,state:ctx.s,snapshot:JSON.stringify(ctx.snapshot())}
  const [{readScan,measureScan},{registrationDefaults,buildTarget},{fitCustom,releaseCustomFit,customKeypoints}]=await Promise.all([
    import('../conform/read-scan.js'),import('../conform/custom-target.js'),import('../conform/custom/index.js')
  ])
  signal.throwIfAborted()
  let keypoints
  if(args.keypoints){
    try{keypoints=readPins(args.keypoints,availablePins(customKeypoints,variant))}
    catch{throw new CommandError('Use unique template points from Custom mesh → Points for the selected layout. Body excludes head landmarks.')}
  }
  const source=await store.readMesh(file,item.folder).catch(()=>{
    throw new CommandError('Choose an existing OBJ or GLB up to 256 MB in the authorized Projects folder.')
  })
  const mesh=await readScan(source,{signal,onProgress:progress})
  if(mesh.format==='GLB'&&units!=='auto')throw new CommandError('GLB uses metres. Leave units on auto.')
  const b=ctx.runtime.root
  const target=buildTarget(b,mesh,null,{...registrationDefaults(),variant,up:axis,units,height:heightCm,turn})
  try{
    item.fit=await fitCustom(b,target.positionsCm,target.triangles,{
      signal,variant,fitFace,keypoints,onProgress:({stage,iteration,total})=>progress(stage+' · '+iteration+' / '+total)
    })
  }finally{await releaseCustomFit(b)}
  const result=item.fit,d=result.diagnostics
  if(!result.reconstructedPositionsCm.every(Number.isFinite)||!result.positions.every(Number.isFinite))
    throw new CommandError('Invalid fit. Check the input coordinates and pose.')
  progress('Checking surface distances…')
  const q=await measureScan(result.reconstructedPositionsCm,target,signal,b.triangles)
  check(ctx,item,store,signal)
  const report=commands.humanoit_fit_mesh.outputSchema.parse({
    fitId:crypto.randomUUID(),axis:target.up,units:mesh.format==='GLB'?'m':({1:'cm',100:'m',0.1:'mm'})[target.unit],
    heightCm:target.cm,faceFitted:!!result.face,
    initialRmsMm:d.initial.rmsMm,fittedRmsMm:d.fit.rmsMm,finalRmsMm:d.reconstructed.rmsMm,
    ...(keypoints&&{keypointCount:d.keypoints,pinRmsMm:d.reconstructed.pinRmsMm}),
    gaps:{rmsMm:q.rms,p95Mm:q.p95,maxMm:q.mm[q.worst],over5mm:q.above5,samples:q.count},
    ...(q.reverseGaps&&{reverseGaps:q.reverseGaps})
  })
  item.fitId=report.fitId
  previews.set(ctx,item)
  ctx.notify('Mesh preview · RMS '+report.finalRmsMm.toFixed(2)+' mm · Fit → scan max '+report.gaps.maxMm.toFixed(2)+' mm'+
    (q.reverseGaps?' · Scan → fit sample max '+q.reverseGaps.maxMm.toFixed(2)+' mm':'')+' · No changes applied.')
  return report
}

async function apply(ctx,{fitId},store,signal,progress){
  const item=previews.get(ctx)
  if(!item||fitId!==item.fitId)throw new CommandError('Use the latest fitId from this session or run the fit again.')
  const {commitCustomBody}=await import('../conform/apply.js')
  const guard=()=>check(ctx,item,store,signal)
  guard()
  await commitCustomBody(ctx,item.fit,1,progress,guard)
  cleanup(ctx)
  return {fitId,applied:true,faceFitted:!!item.fit.face}
}

export async function run(ctx,name,args,{signal,progress}){
  if(ctx.s.engine!=='epic')throw new CommandError('Custom fitting requires the MetaHuman body model.')
  if(ctx.s.rig)throw new CommandError('Remove the animation rig before fitting.')
  if(ctx.motion?.active)throw new CommandError('Stop motion playback before fitting.')
  const {projectStore}=await import('../app/project-catalog.js')
  signal.throwIfAborted()
  if(!projectStore||projectStore.connected===false)
    throw new CommandError('Choose and authorize a Projects folder in Open or Save As.')
  const preview=name==='humanoit_fit_mesh'
  const result=await ctx.task(preview?'Reading custom mesh…':'Applying fitted identity…',async()=>{
    try{
      return await (preview?fit:apply)(ctx,args,projectStore,signal,message=>{
        ctx.dom.busy.textContent=message
        progress(message)
      })
    }catch(e){
      if(e instanceof CommandError)return e
      throw e
    }
  })
  if(result instanceof CommandError)throw result
  if(!result)throw new CommandError('Could not complete the fit. Check the editor for details.')
  return result
}
