import {button,info,section,select} from '../app/ui.js'
import {regions,stride} from './curves.js'
import {setGuideWidth} from './guide-width.js'

const categories={
  Shape:'Shape, Sculpt and Part',Comb:'Comb and Grab',Puff:'Puff',Smooth:'Smooth',Grow:'Grow',
  Cut:'Cut and Scissors',Tint:'Tint and Untint',Roots:'Painted root lengths',
  Pin:'Pins',Refine:'Lock refinements',All:'All edits'
}
const aliases={Sculpt:'Shape',Part:'Shape',Grab:'Comb',Scissors:'Cut',Untint:'Tint'}
const category=op=>aliases[op]??op

// A reopened style has stroke data but no undo history. Keep the original
// order and untouched rows, including paths shared with an undo checkpoint.
export function planEditReset(groom,base,zones,{guideFilter,zone},kind){
  const scope=new Set(),affected=new Set(),edits=[]
  for(let id=0;id<zones.length;id++)
    if((!zone||zones[id]===zone)&&(!guideFilter||guideFilter.has(id)))scope.add(id)
  function remove(id){
    if(!scope.has(id))return false
    affected.add(id)
    return true
  }
  let motion=false,roots=groom.rootOffsets
  for(const edit of groom.edits){
    const type=category(edit.op)
    if(kind!=='All'&&kind!==type){edits.push(edit);continue}
    const key=edit.op==='Scissors'?'cuts':edit.op==='Refine'?'locks':'hits'
    const rows=edit[key]
    let kept
    if(key==='cuts'){
      // Invert fiberKey() even for strands omitted at the current density.
      // Imported styles use source rows. Both preset key layouts encode
      // the guide as the remainder, including Cascade's child ordinals.
      kept=[]
      const n=base.src.length/stride
      for(let i=0;i<rows.length;i+=2){
        const id=base.fibers?base.links[rows[i]]:rows[i]%n
        if(!remove(id))kept.push(rows[i],rows[i+1])
      }
    }else kept=rows.filter(([id])=>!remove(id))
    if(kept.length===rows.length){edits.push(edit);continue}
    if(type!=='Tint')motion=true
    if(kept.length)edits.push({...edit,[key]:kept})
  }
  if(roots&&(kind==='All'||kind==='Roots')){
    for(const id of scope)if(roots[id]){
      if(roots===groom.rootOffsets)roots=roots.slice()
      roots[id]=0
      affected.add(id)
    }
    if(roots!==groom.rootOffsets&&!roots.some(Boolean))roots=undefined
  }
  const clearWidths=groom.guideWidths&&(kind==='All'||kind==='Refine')
  if(clearWidths)for(const id of scope)if(groom.guideWidths[id]!==100)affected.add(id)
  return {count:scope.size,affected:affected.size,motion,apply(target){
    if(!affected.size)return
    target.edits=edits
    if(roots)target.rootOffsets=roots
    else delete target.rootOffsets
    if(clearWidths)setGuideWidth(target,scope,100)
  }}
}

export function resetEdits(ctx,ui,area){
  const studio=ctx.stage.figure.studio,groom=ctx.s.look.groom,asset=studio.asset
  const hint=info(''),reset=button('Reset edits',commit,'RotateCcw','secondary fill')
  reset.disabled=true
  // Keep the category after a reset, so a second click cannot silently
  // advance to the next kind of stroke when the inspector is rebuilt.
  if(ui.resetChoice?.groom!==groom||ui.resetChoice.tool!==ui.tool){
    const tool=category(ui.tool)
    const kind=Object.hasOwn(categories,tool)?tool:category(groom.edits[0]?.op)??(groom.rootOffsets?'Roots':groom.guideWidths?'Refine':'Shape')
    ui.resetChoice={groom,tool:ui.tool,kind}
  }
  const choice=ui.resetChoice
  const menu=select('Edits to reset',categories,choice.kind,value=>{choice.kind=value;sync()})
  const box=section(ctx,'Reset edits',[menu,hint,reset])
  area.append(box)
  let previous
  function plan(){
    if(ctx.s.look.groom===groom&&studio.asset===asset&&studio.base&&studio.styled)
      return planEditReset(groom,studio.base,studio.styled.zones,ui,choice.kind)
  }
  function sync(){
    if(!box.open)return
    // A material slider can refresh the inspector every frame. Check
    // stroke references first. Scissors replaces only its cuts array.
    const inputs=[choice.kind,ui.guideFilter,ui.groupIndex,ui.zone,studio.base,ui.zone?studio.styled?.zones:!!studio.styled,
      groom.rootOffsets,groom.guideWidths,...groom.edits.map(e=>e.cuts??e)]
    if(inputs.length===previous?.length&&inputs.every((v,i)=>v===previous[i]))return
    previous=inputs
    const next=plan(),ids=ui.guideFilter,group=groom.lockGroups?.[ui.groupIndex]
    const saved=group&&ids?.size===group.guides.length&&group.guides.every(id=>ids.has(id))
    const selection=ids&&(saved?group.name:'Selection')
    const scope=[selection,ui.zone&&regions[ui.zone]].filter(Boolean).join(' · ')||'All guides'
    reset.disabled=!next?.affected
    hint.textContent=!next?'Open a fitted hairstyle to reset edits.':!next.count?'No guides selected in this section.':
      scope+' · '+next.affected+' of '+next.count+(next.count===1?' guide':' guides')+' affected. Saved groups stay in place.'
  }
  function commit(){
    if(ctx.loading)return
    const next=plan()
    if(!next?.affected)return
    ctx.edit(s=>{
      next.apply(s.look.groom)
      studio.refresh()
    },'commit',{scene:false,panel:true})
    if(next.motion&&ctx.motion.active)ctx.motion.refresh()
  }
  box.addEventListener('toggle',sync)
  ctx.watch(sync)
}
