// The clothes of the Tara body, at the top of the Clothing > Outfit page.
import {taraBottoms,taraTops} from '../studio/tara-clothes.js'
import {button,colorPicker,div,pressed,section} from './ui.js'

const colors=['#f2efe9','#292936','#22232e','#3c5a86','#7a2e3a','#4f6b4a','#c98f5a','#b1adb8']

export function taraClothesPanel(ctx){
  const slot=(key,label,styles,color,empty)=>{
    const chips=Object.entries({none:empty,...styles}).map(([id,name])=>{
      const chip=button(name,()=>ctx.edit(s=>{s.look[key]=id;s.look.clothing=true},'commit',{panel:true}),'','secondary small')
      return pressed(chip,(ctx.s.look[key]??'none')===id)
    })
    const row=div('',...chips)
    row.style.cssText='display:flex;flex-wrap:wrap;gap:6px'
    const list=[row]
    if((ctx.s.look[key]??'none')!=='none')list.push(colorPicker(ctx,label+' color',colors,()=>ctx.s.look[color],(value,phase)=>ctx.edit(s=>{s.look[color]=value;s.look.clothing=true},phase)))
    return section(ctx,label,list,true)
  }
  return div('',slot('taraTop','Top',taraTops,'top','No top'),slot('taraBottom','Bottom',taraBottoms,'shorts','No bottom'))
}
