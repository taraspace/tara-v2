import {packDrape} from './drape.js'
import {waitForEditor} from './rest-fit.js'

// UI and assistant bakes use the same snapshot and commit. A late solver
// result can never replace a newer pose, layer, document or grant.
export async function bakeProjectDrape(ctx,item,instance,{signal,solve,valid,progress,interactive}){
  const project=ctx.s
  signal.throwIfAborted()
  const snapshot=instance.bakeInput()
  ctx.panel(true)
  const {positions,stats}=await solve(item,snapshot,signal,{rebuild:true,interactive,report:progress})
  await waitForEditor(()=>ctx.loading,signal)
  signal.throwIfAborted()
  if(project!==ctx.s||ctx.pending||ctx.motion.active||ctx.motion.dynamic||!item.visible||
    !project.wardrobe?.items.includes(item)||!valid()||!snapshot.valid())return {status:'stale'}
  const drape=packDrape(snapshot,positions)
  instance.reset()
  ctx.edit(()=>{item.drape=drape},'commit')
  if(ctx.s!==project||item.drape!==drape)throw Error('The editor rejected the garment bake.')
  await ctx.files?.recovery?.flush()
  return {status:'baked',stats}
}
