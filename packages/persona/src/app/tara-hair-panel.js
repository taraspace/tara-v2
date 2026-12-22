// The Hairstyle page of the Tara body.
import {taraHairStyles} from '../studio/tara-hair.js'
import {button,colorPicker,component,div,pressed,section} from './ui.js'

const colors=['#161618','#352729','#583c35','#7b4731','#975b3d','#ce9c67','#d7c4a7','#d3d1ca']

export function taraHairPanel(ctx){
  const styles=Object.entries({none:{name:'No hair'},...taraHairStyles}).map(([id,style])=>{
    const chip=button(style.name,()=>ctx.edit(s=>{s.look.taraHair=id;s.look.showHair=true},'commit',{panel:true}),'','secondary small')
    return pressed(chip,(ctx.s.look.taraHair??'none')===id)
  })
  const row=div('',...styles)
  row.style.cssText='display:flex;flex-wrap:wrap;gap:6px'
  return div('param-body',section(ctx,'Hairstyle',[
    row,
    component(ctx,{id:'taraHairLength',label:'Length',min:40,max:160,step:1,unit:'%',default:100},s=>s.look),
    colorPicker(ctx,'Hair color',colors,()=>ctx.s.look.hairColor,(value,phase)=>ctx.edit(s=>{s.look.hairColor=value},phase)),
  ],true))
}
