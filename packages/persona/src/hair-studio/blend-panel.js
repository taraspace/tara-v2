import {button,div,info,readFile,row,section,select,slider,span,toggle,tool} from '../app/ui.js'
import {hairstyleLimit} from '../platform/hairstyles.js'
import {planBlend} from './blend.js'

// A document keeps its own undo stack across panel changes and undo/redo.
// Retain a single recipe there without copying source strands into history.
const sessions=new WeakMap()
export function blendTools(ctx,ui,area){
  const studio=ctx.stage.figure.studio,groom=ctx.s.look.groom,asset=studio.asset
  if(!groom?.strandOnly||!asset?.strandOnly)return
  const owner=ctx.undo??ui,sourceId=studio.assetId??asset
  let state=sessions.get(owner)
  if(state?.sourceId!==sourceId){
    state={sourceId,amount:50,protect:'',finish:false}
    sessions.set(owner,state)
  }
  const groups=groom.lockGroups??[]
  if(!groups.some(g=>g.name===state.protect))state.protect=''
  const status=span('hint'),hint=info(''),file=info('')
  file.style.overflowWrap='anywhere'
  const ready=()=>!ctx.loading&&ctx.s.look.groom===groom&&asset===studio.asset&&studio.root.visible&&
    !ctx.stage.model?.preview&&!ctx.stage.model?.hairPlayback&&sessions.get(owner)===state
  let loading=false
  function remember(other,name){
    state.other=other
    state.name=name
    sync()
  }
  const snapshot=button('Snapshot',()=>{
    if(ready())remember(structuredClone(groom),'Current shape at snapshot')
  },'Copy','secondary','Keep the current hairstyle as the blend source for this session')
  const open=button('Open .hair',async()=>{
    if(!ready()||loading)return
    loading=true
    sync()
    try{
      const chosen=await readFile('.hair')
      if(!chosen||!ready()||!box.isConnected)return
      if(chosen.size>hairstyleLimit(false))throw Error('Choose a hairstyle under 130 MB.')
      const [{readBlendSource},bytes]=await Promise.all([import('./blend-file.js'),chosen.arrayBuffer()])
      if(!ready()||!box.isConnected)return
      remember(readBlendSource(bytes,asset,studio.assetId,groom),chosen.name)
    }catch(error){
      if(ready()&&box.isConnected)ctx.error(error)
    }finally{loading=false;sync()}
  },'Upload','secondary')
  const clear=tool('X','Clear blend source',()=>remember(null,''))
  const protect=select('Protect group',[['','None'],...groups.map(g=>[g.name,g.name])],
    state.protect,v=>{state.protect=v;sync()})
  const amount=slider(ctx,{label:'Blend amount',min:1,max:100,unit:'%'},()=>state.amount,v=>{state.amount=v})
  const finish=toggle('Include local finish',state.finish,v=>{state.finish=v;sync()})
  const apply=button('Apply blend',()=>{
    if(!ready()||loading||!state.other)return
    try{
      const result=planBlend(asset,groom,state.other,selection(),state.finish)
      ctx.edit(s=>{
        Object.assign(s.look.groom,result.groom)
        studio.refresh()
      },'commit',{panel:true,scene:false})
      if(ctx.s.look.groom?.edits===result.groom.edits){
        if(ctx.motion.active)ctx.motion.refresh()
        ctx.notify('Blended '+result.changed+(result.changed===1?' guide.':' guides.'))
      }
    }catch(error){ctx.error(error)}
  },'Blend','primary fill')
  function selection(){
    const ids=new Map(),zones=studio.styled?.zones
    const skip=new Set(groups.find(g=>g.name===state.protect)?.guides)
    for(let id=0;id<(zones?.length??0);id++){
      if(skip.has(id)||ui.zone&&zones[id]!==ui.zone||ui.guideFilter&&!ui.guideFilter.has(id))continue
      ids.set(id,state.amount/100)
    }
    return ids
  }
  let previous
  function sync(){
    const enabled=ready()&&!loading
    const inputs=[enabled,state.other,state.protect,state.finish,ui.zone,ui.guideFilter,studio.styled?.zones]
    if(previous&&inputs.every((v,i)=>v===previous[i]))return
    previous=inputs
    const count=selection().size
    status.textContent=count+(count===1?' guide':' guides')
    file.textContent=state.name||'Take a snapshot before editing or open another save of the same strands.'
    snapshot.disabled=open.disabled=!enabled
    clear.hidden=!state.other
    clear.disabled=!enabled
    apply.disabled=!enabled||!state.other||!count
    hint.textContent=!count?'No guides left. Check Section, Lock group and Protect.':
      'Moves the selected guides toward the source.'+(state.finish?' Also blends tint strength, local thickness and root offsets.':' Keeps the current finish.')
  }
  const box=section(ctx,'Blend saves',[div('groom-row',snapshot,open,clear),file,
    groups.length>0&&row('Protect',protect),amount,finish,hint,apply],false,status)
  area.append(box)
  ctx.watch(sync)
}
