import {isTop,conflicts,garmentSlot} from './definitions.js'
import {normalizeWardrobe} from './wardrobe.js'

// The outfit owns only the editable clothing stack. Preserve the character,
// including imported assets that remain available in the imported meshes panel.
export function wearOutfit(state,packed){
  const next=normalizeWardrobe(packed)
  if(!next?.items.some(item=>item.visible))throw Error('Choose an outfit with a visible piece.')
  state.wardrobe=next
  Object.assign(state.look,{shade:'studio',clothing:true,outer:'none',bottom:'none',
    skirt:false,stockings:0})
}

export function changeTop(wardrobe,id){
  const top=wardrobe.items.find(i=>i.id===id)
  if(!top||!isTop(top))throw Error('Select a tailored top.')
  for(const item of wardrobe.items){
    if(garmentSlot(item.type)===garmentSlot(top.type)||conflicts(top.type,item.type))item.visible=item===top
  }
  wardrobe.selected=top.id
}

export function outfitName(wardrobe){
  const visible=wardrobe?.items.filter(i=>i.visible)
  return visible?.length?visible.slice(0,2).map(i=>i.name).join(' + ').slice(0,64):''
}
