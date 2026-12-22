import {readyGarmentMaps} from '../clothing/shader.js'
import {commands} from './controls-protocol.js'
import {run} from './controls.js'
import {CommandError} from './errors.js'
import {previewFile} from './wizard.js'

// Review the actual assembled character, including its current pose and
// visible layers. Each reference is one half of a 16:9 sheet (8:9).
export async function captureBranch(ctx,nodeId,options){
  const portrait=nodeId==='head'||nodeId==='hair'
  if(!portrait&&nodeId!=='body'&&nodeId!=='clothing')
    throw new CommandError('Choose Body, Head, Hair or Clothing for a review capture.')
  const {signal,guard}=options
  const {origin,s,stage,model}=ctx
  const edit=ctx.undo?.at(-1)
  function check(){
    signal.throwIfAborted()
    guard()
    if(ctx.origin!==origin||ctx.s!==s||ctx.stage!==stage||ctx.model!==model||ctx.undo?.at(-1)!==edit)
      throw new CommandError('The character changed. Capture the comparison again.')
    if(!stage?.model)throw new CommandError('Wait for the character to finish loading.')
  }
  check()
  try{
    await Promise.all([stage.figure.surface.library.ready(),readyGarmentMaps(stage.figure.group)])
  }catch{
    check()
    throw new CommandError('Check skin and clothing textures before capturing the comparison.')
  }

  // Native capture renders synchronously and restores the viewport in
  // finally. Take both views in one turn so playback cannot advance between
  // them. The left camera is at +X, projecting the nose (+Z) to screen left.
  const spec=commands.humanoit_capture
  function capture(angle){
    check()
    const args=spec.inputSchema.parse({angle,focus:portrait?'head':'full',width:1024,height:1152})
    return spec.outputSchema.parse(run(ctx,'humanoit_capture',args,options)).image
  }
  // The approved Head assets are bald. Hide both renderers before framing
  // (a visible groom widens the head camera). Never edit the saved look.
  const hidden=nodeId==='head'?[stage.figure.portrait?.hair,stage.figure.studio?.root].filter(group=>group?.visible):[]
  try{
    for(const group of hidden)group.visible=false
    if(hidden.length)stage.renderer.shadowMap.needsUpdate=true
    const front=capture('front'),side=capture('left')
    check()
    return {front:previewFile(front,nodeId+'-front'),side:previewFile(side,nodeId+'-side')}
  }finally{
    if(hidden.length){
      for(const group of hidden)group.visible=true
      stage.renderer.shadowMap.needsUpdate=true
      stage.render()
    }
  }
}
