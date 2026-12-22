import {propertyReadout} from '../app/inspector.js'
import {div,toggle} from '../app/ui.js'
import {surfaceFamily} from './definitions.js'
import {fabrics} from './wardrobe.js'

export function garmentProperties(ctx,id,region){
  const garment=()=>ctx.s.wardrobe?.items.find(item=>item.id===id)
  const patch=()=>garment().regions[region]
  return {
    key:'garment:'+id+':'+region,title:'Garment',icon:'Shirt',
    valid:()=>!!garment()?.regions[region],
    render(watch){
      const visible=toggle('Visible',false,on=>ctx.edit(s=>{
        const item=s.wardrobe.items.find(item=>item.id===id)
        item.visible=on
        if(on){s.look.clothing=true;s.look.shade='studio'}
      },'commit',{panel:ctx.tab==='Clothing'}))
      const input=visible.querySelector('input')
      watch(()=>input.checked=garment().visible!==false)
      return div('pad stack',propertyReadout(watch,'Name',()=>garment().name),
        propertyReadout(watch,'Region',()=>patch().name),
        surfaceFamily(garment())!=='jewelry'&&propertyReadout(watch,'Fabric',()=>patch().zfab?.name||fabrics[patch().fabric]?.name||patch().fabric),
        propertyReadout(watch,'Color',()=>patch().material.color),visible)
    }
  }
}
