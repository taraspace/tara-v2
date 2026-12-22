import {button,clamp,info,slider} from '../app/ui.js'
import {accentMask,regions} from './curves.js'
import {paintRoots} from './brush.js'

function selected(styled,{zone,guideFilter}){
  const ids=[],zones=styled?.zones
  if(!zones||!zone&&!guideFilter)return ids
  for(let id=0;id<zones.length;id++)
    if((!zone||zone===zones[id])&&(!guideFilter||guideFilter.has(id)))ids.push(id)
  return ids
}

// Key variation by the original guide, independent of drawing order, density
// or the rest of the selection. Filling again restores the same root lengths.
function variation(id){
  const key=Math.imul(id+1,0x9e3779b1)
  return (Math.imul(key^(key>>>16),0x85ebca6b)>>>0)/2147483648-1
}

// Prepare a change before opening an undo checkpoint. The saved style uses
// ordinary root offsets and brush strokes, with no dependency on a selection.
function plan(groom,styled,ui){
  const ids=selected(styled,ui),op=ui.tool
  if(!ids.length)return
  if(op==='Roots'){
    const spread=clamp(ui.rootVariation??0,0,40),shift=ui.rootShift??0
    if(!Number.isFinite(shift)||!Number.isFinite(spread))return
    const next={rootOffsets:groom.rootOffsets}
    paintRoots(next,ids.map(id=>[id,1]),id=>shift+variation(id)*spread)
    const count=ids.filter(id=>(next.rootOffsets?.[id]??0)!==(groom.rootOffsets?.[id]??0)).length
    if(!count)return
    return {count,apply(target){
      target.strandDetail=true
      if(next.rootOffsets)target.rootOffsets=next.rootOffsets
      else delete target.rootOffsets
    }}
  }
  const weight=clamp((ui.strength??80)/100,0,1),hits=[]
  if(!(weight>0))return
  if(op==='Pin'){
    const hold=Math.fround(.96*weight),holds=styled.holds.slice()
    // A series of scripted fills can share the same fitted guide snapshot.
    for(const edit of groom.edits)if(edit.op==='Pin')
      for(const [id,w] of edit.hits)holds[id]=Math.max(holds[id],Math.fround(.96*w))
    for(const id of ids)if(hold>holds[id])hits.push([id,weight])
  }else if(op==='Tint'||op==='Untint'){
    const mask=accentMask(groom),target=op==='Tint'?1:0
    for(const id of ids)
      if(Math.fround(mask[id]+(target-mask[id])*weight)!==mask[id])hits.push([id,weight])
  }
  if(hits.length)return {count:hits.length,apply(target){
    target.edits.push({op,t:.5,delta:[0,0,0],hits})
  }}
}

export function paintSelectedGuides(groom,styled,ui){
  const change=plan(groom,styled,ui)
  change?.apply(groom)
  return change?.count??0
}

export function paintSelection(ctx,ui,area){
  const {tool}=ui
  if(!['Roots','Tint','Untint','Pin'].includes(tool))return
  const studio=ctx.stage.figure.studio,groom=ctx.s.look.groom,asset=studio.asset
  const ready=()=>!ctx.loading&&ctx.s.look.groom===groom&&studio.asset===asset&&studio.root.visible&&ui.tool===tool&&
    !ctx.stage.model?.preview&&!ctx.stage.model?.hairPlayback
  const hint=info('')
  const apply=button('Apply to selection',()=>{
    if(!ready())return
    const change=plan(groom,studio.styled,ui)
    if(!change)return ctx.notify('No guides need a change.')
    ctx.edit(s=>change.apply(s.look.groom),'commit',{panel:true})
  },'Check','secondary fill')
  ctx.watch(()=>{
    const n=selected(studio.styled,ui).length
    apply.disabled=!ready()||!n
    const scope=ui.zone?' in '+regions[ui.zone]:' selected'
    hint.textContent=n?n+' guide'+(n===1?'':'s')+scope+'. Hidden locks included.':
      'Choose a lock group or section to apply this brush to all its guides.'
  })
  if(tool==='Roots')area.append(slider(ctx,{label:'Fill variation ±',min:0,max:40,unit:'mm'},
    ()=>ui.rootVariation??0,v=>{ui.rootVariation=v},
    {disabled:()=>apply.disabled,tip:'Vary the length offset by guide. Filling replaces previous offsets at full strength.'}))
  area.append(apply,hint)
}
