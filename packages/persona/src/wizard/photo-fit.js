import {facePlacement,slot} from '../app/reference-data.js'

export async function fitPhotos({ctx,state,nodeId,imageUrl,signal,onProgress}){
  const face=nodeId==='head'
  const {previews}=state.nodes
  if(!['body','head'].includes(nodeId)||!state.started||state.paused||
    !['working','ready','error'].includes(state.nodes[nodeId].status)||
    !['done','approved'].includes(previews.status))throw Error('Finish the previews and resume fitting first.')
  const {s,origin}=ctx
  if(s.engine!=='epic'||s.rig||!face&&ctx.fixed)throw Error('Open an editable, unrigged character project.')
  if(ctx.pending||ctx.loading||ctx.motion.active||ctx.motion.dynamic)throw Error('Stop motion and finish the current edit before fitting.')
  const baseline=JSON.stringify(s)
  function guard(){
    signal.throwIfAborted()
    if(ctx.s!==s||ctx.origin!==origin||ctx.pending||ctx.motion.active||ctx.motion.dynamic)
      throw Error('The character changed. Check the current project before fitting again.')
  }
  guard()
  const angles=face?['Front','Left']:['Front','Side','Back']
  const ids=angles.map(angle=>previews.outputs[(face?'face-':'body-')+(angle==='Left'?'side':angle.toLowerCase())])
  if(new Set(ids).size!==ids.length||ids.some(id=>!id||!Object.hasOwn(state.images,id)))
    throw Error('Supply a separate fitting image for every view.')
  const urls=ids.map(imageUrl)
  if(urls.some(url=>!url?.startsWith('blob:')))throw Error('These previews are unavailable. Check the generated views.')
  const {autoAlign}=await import('../app/auto-align/index.js')
  const pairs=await Promise.all(angles.map(async(angle,index)=>{
    const image=new Image()
    image.src=urls[index]
    await image.decode().catch(()=>{throw Error('Cannot open the '+angle.toLowerCase()+' preview.')})
    const item=face?facePlacement():{height:ctx.stage.figure.geometry.boundingBox.max.y,x:0,y:0,flip:false}
    const layer=document.createElement('div')
    layer.append(image)
    return {angle,key:slot(angle,face),item:()=>item,layer}
  }))
  function unchanged(){
    guard()
    if(ctx.loading||JSON.stringify(s)!==baseline)throw Error('The project changed during fitting. Inspect it before retrying.')
  }
  unchanged()
  let last=0
  const result=await autoAlign(ctx,pairs,face,face?'face':'both',undefined,{
    temporaryPhotos:true,
    // The editor task owns the live rig during the iterative solve.
    guard,beforeCommit:unchanged,
    async onProgress(text){
      if(last&&performance.now()-last<900)return
      last=performance.now()
      await onProgress?.(text)
    }
  })
  signal.throwIfAborted()
  if(!result?.message)throw Error('Auto Align could not finish. Check the reference images and the editor warnings.')
  return result.message.slice(0,500)
}
