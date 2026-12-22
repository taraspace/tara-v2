import {sourceFootDetail,footFields,toeToneIds,toeJointIds} from '../extremities/foot-detail.js'
import {attr,div,button,info,slider,section,pressed,tool,titleRow,toggle} from './ui.js'

// Keep the side-specific trunk and junction offsets when applying a look.
// These are local material and relief settings, independent of body skin tone.
export const veinLooks=[
  {label:'Swept',values:{veins:116,width:95,pattern:33,branches:72,veinRelief:131,veinColor:70}},
  {label:'Outer',values:{veins:98,width:87,pattern:67,branches:61,veinRelief:118,veinColor:65}},
  {label:'Fine',values:{veins:62,width:67,pattern:100,branches:92,veinRelief:64,veinColor:72}}
]
export const surfaceLooks=[
  {label:'Defined',values:{
    tendon:130,tendonFlex:96,muscle:50,bone:109,achilles:94,
    ...veinLooks[0].values,
    lightness:-39,saturation:-30,warmth:62,tipWarmth:15,knuckleWarmth:24,soleWarmth:8,pigment:84,
    wrinkles:96,roughness:64,pressure:84,recovery:.8
  }},
  {label:'Soft',values:{
    tendon:47,tendonFlex:72,muscle:74,bone:43,achilles:48,
    veins:38,width:78,pattern:67,branches:58,veinRelief:41,veinColor:71,
    lightness:9,saturation:-42,warmth:32,tipWarmth:8,knuckleWarmth:-12,soleWarmth:-20,pigment:46,
    wrinkles:61,roughness:56,pressure:69,recovery:.6
  }},
  {label:'Warm',values:{
    tendon:50,tendonFlex:81,muscle:90,bone:46,achilles:52,
    veins:27,width:84,pattern:100,branches:64,veinRelief:39,veinColor:54,
    lightness:-13,saturation:-18,warmth:70,tipWarmth:36,knuckleWarmth:18,soleWarmth:42,pigment:65,
    wrinkles:78,roughness:73,pressure:99,recovery:.88
  }}
]
const descriptions=[
  'Pronounced tendons and raised veins with subtle color',
  'Gentle contours, faint vessels and paler knuckles',
  'Soft contours with warmth in the toe tips and sole'
]
const groups=[
  ['Veins',['veins','pattern','branches','width','veinRelief','veinColor','branchRelief','trunk','trunkSlant','arch']],
  ['Tendons and contours',['tendon','tendonFlex','toeExtensors','fineRelief','tendonLight','crestLight','outerSweep','lateralChannel','ankleHollow','ankleRidge','muscle','bone','cushion','achilles','tipSmoothness']],
  ['Skin tone and texture',['studySkin','lightness','saturation','toneHeight','rose','warmth','tipWarmth','knuckleWarmth','cuticleWarmth','nailOcclusion','toeOcclusion','toeShadowRange','medialWarmth','outerFlush','soleWarmth','pigment','wrinkles','roughness','matte']],
  ['Toe skin',['toeMatte',...toeToneIds]],
  ['Toe joint detail',toeJointIds],
  ['Pressure response',['pressure','recovery']]
]
const sides=ctx=>ctx.side==='both'?['left','right']:[ctx.side]
function apply(s,side,settings){
  if(settings){
    s.look.footDetail??={}
    s.look.footDetail[side]={...settings}
  }else if(s.look.footDetail){
    delete s.look.footDetail[side]
    if(!Object.keys(s.look.footDetail).length)delete s.look.footDetail
  }
}
export function resetFootSurface(ctx,s){
  for(const side of sides(ctx))apply(s,side,ctx.origin.state.look.footDetail?.[side])
}
export function copyFootSurface(s,from,to){
  apply(s,to,s.look.footDetail?.[from])
}
export function applyFootLook(s,side,values){
  apply(s,side,{...sourceFootDetail[side],...values})
  s.look.shade='studio'
}
export function applyVeinLook(s,side,values){
  if(!s.look.footDetail?.[side])applyFootLook(s,side)
  Object.assign(s.look.footDetail[side],values)
  s.look.shade='studio'
}
export function footDetailPanel(ctx){
  const active=sides(ctx)
  const get=(s,side,id)=>s.look.footDetail?.[side]?.[id]??sourceFootDetail[side][id]
  const enabled=toggle('Detailed skin',false,on=>ctx.edit(s=>{
    for(const side of active){
      if(!on)apply(s,side,null)
      else if(!s.look.footDetail?.[side])applyFootLook(s,side)
    }
  }))
  const check=enabled.querySelector('input')
  const reset=tool('RotateCcw','Reset foot surface',()=>ctx.edit(s=>resetFootSurface(ctx,s)),'reset-section')
  const looks=surfaceLooks.map(({label,values},i)=>button(label,()=>ctx.edit(s=>{
    for(const side of active)applyFootLook(s,side,values)
  }),'','chip',descriptions[i]))
  const layouts=veinLooks.map(({label,values})=>button(label,()=>ctx.edit(s=>{
    for(const side of active)applyVeinLook(s,side,values)
  }),'','chip','Apply vein settings only'))
  const top=div('pad stack',titleRow('Foot surface',div('split',enabled,reset)),
    attr(div('chip-grid',looks),{role:'group','aria-label':'Foot surface looks'}))
  ctx.watch(()=>{
    const on=active.filter(side=>ctx.s.look.footDetail?.[side])
    check.checked=on.length===active.length
    check.indeterminate=on.length>0&&!check.checked
    for(const [i,{values}] of veinLooks.entries()){
      pressed(layouts[i],check.checked&&active.every(side=>Object.entries(values).every(([id,v])=>get(ctx.s,side,id)===v)))
    }
    for(const [i,{values}] of surfaceLooks.entries()){
      pressed(looks[i],check.checked&&active.every(side=>footFields.every(({id})=>
        get(ctx.s,side,id)===(values[id]??sourceFootDetail[side][id]))))
    }
  })
  function control(c){
    const row=slider(ctx,c,()=>get(ctx.s,active[0],c.id),(value,phase)=>ctx.edit(s=>{
      for(const side of active){
        if(!s.look.footDetail?.[side])applyFootLook(s,side)
        s.look.footDetail[side][c.id]=value
      }
      s.look.shade='studio'
    },phase),{
      aria:'Foot surface '+c.label,
      saved:s=>active.map(side=>get(s,side,c.id)),
      restore:base=>ctx.edit(s=>{
        for(const side of active)if(s.look.footDetail?.[side])s.look.footDetail[side][c.id]=get(base,side,c.id)
      })
    })
    row.dataset.search='Foot surface '+c.label
    return row
  }
  const fields=new Map(footFields.map(c=>[c.id,c]))
  const sections=groups.map(([label,ids])=>{
    const rows=ids.map(id=>control(fields.get(id)))
    if(label==='Veins')rows.unshift(
      attr(div('chip-grid',layouts),{role:'group','aria-label':'Vein styles'}),
      info('These change only the veins. Adjust relief for raised contours and color for the tint beneath the skin.'))
    if(label==='Toe skin')rows.unshift(info('Adjust each toe relative to the foot. These colors follow the skin and leave opaque polish unchanged.'))
    if(label==='Skin tone and texture')rows.unshift(info('Negative warmth values make the selected area paler.'))
    return section(ctx,label,rows,false,null,'Foot surface')
  })
  return div('foot-surface',top,sections)
}
