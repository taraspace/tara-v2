import {bodyColliders} from './cloth-contact.js'
import {nightDesigns} from './night.js'
import {cutPanels,project} from './stretch-fit.js'
import {bind} from './tailored-bind.js'

// Only the construction settings belong in the worker. Dye, textures,
// damage, authored drapes and item identity stay with the live garment.
export function libraryPattern(item){
  const regions=Object.fromEntries(Object.entries(item.regions).map(([name,r])=>[name,{fit:{...r.fit}}]))
  return {type:item.type,regions}
}

export function equalBuffer(a,b){
  if(a.length!==b.length)return false
  for(let i=0;i<a.length;i++)if(a[i]!==b[i])return false
  return true
}

// Match the first, unbaked update of a tailored layer. A worker reuses
// both collider trees for the duration of the same fitting session.
export function fitLibraryPiece({body,ref,frame,support},item,stretch){
  const design=nightDesigns[item.type]
  const cut=cutPanels(body,ref,item)
  const base=cut.positions.slice()
  const contacts=stretch?new Float32Array(base.length):null
  const same=frame===ref||equalBuffer(frame.positions,ref.positions)
  if(!same){
    bind(body,ref,cut.positions,bodyColliders(body,ref)[0].tree)(frame,base)
    design.pose?.(cut,ref,frame,body,base,item)
  }
  const tree=bodyColliders(same?body:support,frame)[0].tree
  project(tree,base,contacts,design.clearance)
  return {cut,base,contacts}
}
