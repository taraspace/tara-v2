import {button,div,info,section,slider,span,tool} from '../app/ui.js'
import {refinementRows,setRefinement} from './lock-refine.js'
import {setGuideWidth} from './guide-width.js'

// Stage a whole pass in the panel. Width-only edits keep the motion bake.
// A new selection starts clean.
export function refineLocks(ctx,ui,area){
  const studio=ctx.stage.figure.studio,groom=ctx.s.look.groom
  const status=span('hint'),hint=info('')
  const defaults=[0,0,0,100],pending=defaults.map(()=>null),values=defaults.slice(),mixed=[]
  let ids=[],rows,widths,filter,zone,zones,edited=false
  const apply=button('Apply',()=>commit(pending),'Check','primary','Apply refinements to these locks')
  const clear=button('Clear',()=>commit(defaults),'RotateCcw','secondary','Remove refinements on these locks')
  const discard=tool('X','Discard pending refinements',()=>{pending.fill(null);ctx.refresh()})

  function sync(){
    const next=refinementRows(groom),groups=studio.styled?.zones
    if(rows!==next||widths!==groom.guideWidths||filter!==ui.guideFilter||zones!==groups||zone!==ui.zone){
      rows=next;widths=groom.guideWidths;filter=ui.guideFilter;zones=groups;zone=ui.zone
      ids=[]
      for(let i=0;i<(zones?.length??0);i++)
        if((!zone||zones[i]===zone)&&(!filter||filter.has(i)))ids.push(i)
      const byGuide=new Map(rows?.map(row=>[row[0],row]))
      edited=ids.some(id=>byGuide.has(id)||(widths?.[id]??100)!==100)
      for(let k=0;k<defaults.length;k++){
        const current=ids.map(id=>k===3?widths?.[id]??100:byGuide.get(id)?.[k+1]??0)
        mixed[k]=current.some(v=>v!==current[0])
        values[k]=ids.length?Math.round(current.reduce((s,v)=>s+v,0)/ids.length):defaults[k]
      }
      pending.fill(null)
    }
    const changed=pending.some(v=>v!==null)
    status.textContent=ids.length+' guide'+(ids.length===1?'':'s')+(changed?' · pending':'')
    apply.disabled=!ids.length||!changed
    clear.disabled=!edited
    discard.hidden=!changed
    hint.textContent=!ids.length?'Select locks in this section or choose All guides.':
      studio.mode==='Guides'||studio.mode==='Shape'?'Switch to Strands to see the refined fibers. Guides keep their shape.':
      mixed.some(Boolean)?'Mixed fields keep each guide’s value until adjusted. Apply changes only the fields you set.':
      'Negative Gather spreads strands apart. Stagger shortens each strand by up to 20%. Local thickness at 100% keeps the global width.'
  }
  function commit(changes){
    if(ctx.loading||!ids.length||ctx.s.look.groom!==groom)return
    const shape=changes.slice(0,3)
    const refit=shape.some((v,k)=>v!==null&&(mixed[k]||v!==values[k]))
    ctx.edit(s=>{
      if(refit)setRefinement(s.look.groom,ids,shape)
      if(changes[3]!==null)setGuideWidth(s.look.groom,ids,changes[3])
      studio.refresh()
    },'commit',{scene:false})
    if(refit&&ctx.motion.active)ctx.motion.refresh()
  }
  ctx.watch(sync)
  const field=(k,label,min,max,unit)=>slider(ctx,{label,min,max,unit},
    ()=>pending[k]??values[k],value=>{
      pending[k]=value===values[k]&&!mixed[k]?null:value
      sync()
    },{disabled:()=>!ids.length,actual:()=>mixed[k]&&pending[k]===null?'Mixed':''})
  area.append(section(ctx,'Refine locks',[
    field(3,'Local thickness',50,180,'%'),field(0,'Gather',-100,100,'%'),
    field(1,'Soften bends',0,100,'%'),field(2,'Stagger tips',0,30,'mm'),
    hint,div('groom-row',apply,clear,discard)
  ],false,status))
}
