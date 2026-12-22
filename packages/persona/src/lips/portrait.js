import {isRigged} from '../rig/modes.js'
import {inheritSource} from '../studio/material-slots.js'
import {detectLips} from './detect.js'
import {fitLips,projectLips,reliefHints} from './fit.js'
import {captureLips} from './surface.js'
import {createLipPreview,refineLipColors,measureLipPose} from './preview.js'

export async function decodeLipPhoto(blob,flip){
  if(!blob||blob.size>32e6)throw Error('Choose a PNG, JPEG or WebP under 32 MB.')
  const url=URL.createObjectURL(blob),image=new Image()
  try{
    image.src=url
    await image.decode()
    return await readPhoto(image,flip)
  }finally{URL.revokeObjectURL(url)}
}

async function readPhoto(image,flip=false){
  const w=image.naturalWidth,h=image.naturalHeight
  if(!(w>=32&&h>=16&&w*h<=48000000))throw Error('Use a clear photo between 32 × 16 pixels and 48 megapixels.')
  const scale=Math.min(1,2048/Math.max(w,h))
  const canvas=Object.assign(document.createElement('canvas'),{width:Math.round(w*scale),height:Math.round(h*scale)})
  const g=canvas.getContext('2d',{willReadFrequently:true})
  if(flip)g.setTransform(-1,0,0,1,canvas.width,0)
  g.drawImage(image,0,0,canvas.width,canvas.height)
  if(scale<1||flip){
    const reduced=await new Promise(resolve=>canvas.toBlob(resolve))
    if(!reduced)throw Error('Unable to prepare the reference.')
    return decodeLipPhoto(reduced,false)
  }
  return {image,pixels:g.getImageData(0,0,w,h)}
}

// Dialogs reuse the same renderer across traces. A batch fit owns a single
// sampler and releases it even if an in-progress render fails or is aborted.
export async function fitTracedLips(ctx,base,ref,trace,{
  geom,surface,asymmetry=false,expression=false,signal,message,renderer
}){
  signal.throwIfAborted()
  const params={data:ctx.body,head:base.head,trace}
  const solution=geom?await fitLips({...params,measure:h=>measureLipPose(ctx,base,h),image:ref.pixels,asymmetry,expression,signal,progress:message}):
    {...projectLips(params),head:base.head}
  signal.throwIfAborted()
  message('Capturing lip detail…')
  const capture=surface?await captureLips(ref.image,trace,geom?{
    body:ctx.body,positions:measureLipPose(ctx,base,solution.head),view:solution.view
  }:null):null
  signal.throwIfAborted()
  message('Rendering your character…')
  const sampler=await renderer(signal)
  const {view,head}=solution
  if(capture){
    const {lowerShelf}=reliefHints(ref.pixels,trace)
    if(lowerShelf!=null)capture.look.lowerLipShade=Math.round(lowerShelf)
  }
  const local=capture?await refineLipColors(sampler,head,capture.look,trace,view,ref.pixels,signal):
    {pixels:await sampler.render(head,{},trace,view),look:null}
  signal.throwIfAborted()
  return {solution,local,trace,chart:capture?.chart,geom}
}

export function lipTraceInfo(trace){
  const {source,confidence,innerUpper,innerLower}=trace
  const closed=innerUpper.every((p,i)=>Math.abs(p[1]-innerLower[i][1])<.01)
  const info={source,confidence,closed,checkContact:!!trace.checkContact}
  if(!(confidence>=.5)){
    info.skipped=true
    info.warning='Uncertain lip trace. Check both corners and correct the contours in Fit lips.'
  }else if(trace.checkContact)info.warning='Check the contact shadow. If the lips are apart, turn off Closed in Fit lips.'
  return info
}

// Return a detached head and a lip-only look patch. The caller owns review
// and application. A single photograph must never pose the jaw or expression.
export async function fitPortraitLips(ctx,image,options={}){
  const {shape=false,signal=new AbortController().signal,progress=()=>{}}=options
  signal.throwIfAborted()
  if(typeof shape!=='boolean')throw Error('Use a boolean for shape.')
  if(ctx.loading||ctx.pending||ctx.motion.active||ctx.comparing)throw Error('Finish editing, stop playback and close Compare before fitting lips.')
  if(ctx.s.engine!=='epic'||!ctx.body.head)throw Error('Choose a Creator face to fit lips.')
  const base=ctx.snapshot()
  if(shape&&isRigged(base))throw Error('This rig is locked. Fit the surface only.')
  if(!inheritSource(base.look))throw Error('Enable material inheritance to fit the surface.')
  const ref=await readPhoto(image)
  signal.throwIfAborted()
  const trace=await detectLips(ref.image)
  signal.throwIfAborted()
  const info=lipTraceInfo(trace)
  if(info.skipped)return {head:base.head,look:{},info}
  let preview
  async function renderer(){
    preview=await createLipPreview(ctx,base)
    signal.throwIfAborted()
    return preview
  }
  try{
    const {solution,local}=await fitTracedLips(ctx,base,ref,trace,{
      geom:shape,surface:true,signal,message:progress,renderer
    })
    Object.assign(info,{shape,portrait:solution.placement.portrait,
      before:solution.before??solution.error,after:solution.after??solution.error,
      width:ref.pixels.width,height:ref.pixels.height})
    return {head:solution.head,look:{...local.look,shade:'studio'},info}
  }finally{preview?.dispose()}
}
