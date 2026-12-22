import {handFields,sourceHandDetail} from '../extremities/hand-detail.js'
import {div,slider,section,tool,titleRow,toggle} from './ui.js'

const sides=ctx=>ctx.side==='both'?['left','right']:[ctx.side]
function setHand(state,side,detail){
  if(detail){
    state.look.handDetail??={}
    state.look.handDetail[side]={...detail}
  }else if(state.look.handDetail){
    delete state.look.handDetail[side]
    if(!Object.keys(state.look.handDetail).length)delete state.look.handDetail
  }
}
export function resetHandSurface(ctx,state){
  for(const side of sides(ctx))setHand(state,side,ctx.origin.state.look.handDetail?.[side])
}
export function copyHandSurface(state,from,to){
  setHand(state,to,state.look.handDetail?.[from])
}

const groups=[
  ['Knuckles and tendons',['knuckle','ridge','distalRidge','knuckleSheen','knuckleLight','knuckleContrast','blanch',
    'tendon','tendonFlex','cushion','tendonLight']],
  ['Skin tone and texture',['lightness','saturation','cool','pigment','backWarmth','mcpWarmth','pipWarmth','dipWarmth','tipWarmth',
    'cuticleWarmth','thumbWarmth','thumbLight','thumbContrast','webFlush','webScatter','wrinkles','roughness']],
  ['Veins',['veinColor','veinRelief','veinWidth','veinPattern','veinSweep']]
]
const byId=new Map(handFields.map(c=>[c.id,c]))

export function handDetailPanel(ctx){
  const active=sides(ctx)
  const read=(s,side,id)=>s.look.handDetail?.[side]?.[id]??sourceHandDetail[side][id]
  function enable(s,side){
    if(!s.look.handDetail?.[side])setHand(s,side,sourceHandDetail[side])
    s.look.shade='studio'
  }
  const toggleDetail=toggle('Detailed skin',false,on=>ctx.edit(s=>{
    for(const side of active)if(on)enable(s,side)
    else setHand(s,side,null)
  }))
  const check=toggleDetail.querySelector('input')
  ctx.watch(()=>{
    const on=active.filter(side=>ctx.s.look.handDetail?.[side]).length
    check.checked=on===active.length
    check.indeterminate=on>0&&!check.checked
  })
  const reset=tool('RotateCcw','Reset hand surface',()=>ctx.edit(s=>resetHandSurface(ctx,s)),'reset-section')
  const heading=div('pad',titleRow('Hand surface',div('split',toggleDetail,reset)))
  function control(id){
    const c=byId.get(id)
    const el=slider(ctx,c,()=>read(ctx.s,active[0],id),(v,phase)=>ctx.edit(s=>{
      for(const side of active){
        enable(s,side)
        s.look.handDetail[side][id]=v
      }
    },phase),{
      aria:'Hand surface '+c.label,
      saved:s=>active.map(side=>read(s,side,id)),
      restore:base=>ctx.edit(s=>{
        for(const side of active)if(s.look.handDetail?.[side])s.look.handDetail[side][id]=read(base,side,id)
      })
    })
    el.dataset.search='Hand surface '+c.label
    return el
  }
  return div('hand-surface',heading,groups.map(([name,ids])=>section(ctx,name,ids.map(control),false,null,'Hand surface')))
}
