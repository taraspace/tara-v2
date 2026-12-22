import {cutKey,drapeKey,fitKey,readDrape,packDrape} from '../clothing/drape.js'
import {samePose} from '../clothing/rest-fit.js'
import {fittedBandKeys} from '../clothing/contact.js'
import {meshPattern} from '../clothing/pattern-mesh.js'
import {normalizePattern,updateAnchors} from '../clothing/pattern.js'
import {patternSurface,measurePattern} from '../clothing/loose.js'
import {bodyColliders} from '../clothing/cloth-contact.js'
import {displayMesh} from '../clothing/loose-surface.js'
import {garmentInput,solveGarments,settlePattern} from '../clothing/nedo.js'

// A cold click can beat the editor's automatic settle. Use the same
// fitting pose and quantization as a saved bake without editing the project.
export async function patternReference({body,model,items,rebuild},{pattern,item},progress){
  const cut=cutKey(model.restPositions,pattern,undefined,fitKey(model.restPositions,body,item))
  const bands=item.type==='skirt'||item.type==='dress'?fittedBandKeys({items}):null
  const key=drapeKey(cut,item,normalizePattern(item.pattern,item.type,true),bands)
  const base=updateAnchors(pattern,body,model,pattern.positions.slice())
  const rotations=model.rotations
  let record=item.drape
  if(record?.key!==key||!samePose(record.rotations,rotations)||record.offsets.length!==base.length/3*8){
    const packet=garmentInput(body,[model.positions],[{pattern,item,poses:[base]}])
    const {positions}=await settlePattern(packet,undefined,base,progress,rebuild)
    record=packDrape({key,base,rotations},positions)
  }
  const delta=readDrape(record)
  return base.map((v,i)=>v+delta[i])
}

// The section workers supply moving attachments. Only after their overlaps
// have been blended can we integrate one continuous garment trajectory.
export async function previewCloth({body,items,model,rebuild},samples,layouts,progress){
  const parts=[]
  let layer=0
  for(const item of items.slice().reverse()){
    if(item.pattern){
      const pattern=meshPattern(item.pattern,{body,frame:model,item,layer})
      const cloth=patternSurface(pattern,item)
      const display=displayMesh(cloth,pattern)
      const slots=layouts.map(l=>l.meshes.findIndex(m=>m.id===item.id))
      if(slots.some((i,k)=>i<0||layouts[k].meshes[i].count*3!==display.attrs.position.length))
        throw Error('The pattern changed while preparing NeDO.')
      // The solved display overwrites the same slot. Save only the raw
      // particles, so changing fabric never feeds a settled pose back in.
      const poses=samples.map(s=>{
        const slot=slots[s.id]
        s.attachments??=[]
        const raw=s.attachments[slot]??=s.positions[6+slot].slice(0,cloth.positions.length)
        if(raw.length!==cloth.positions.length)throw Error('Mismatched cloth attachments.')
        return raw
      })
      parts.push({pattern,cloth,display,item,slots,poses})
    }
    // Match preview-section's collision layers, including footwear and fitted shells.
    layer++
  }
  if(!parts.length)return
  const fitted=parts.filter(p=>!p.pattern.pleats&&p.pattern.pins.length)
  const share=fitted.length ? .2 : 0
  for(const [i,part] of fitted.entries()){
    part.reference=await patternReference({body,model,items,rebuild},part,
      value=>progress?.(share*(i+value)/fitted.length))
  }
  const frames=samples.map(s=>s.positions[0].subarray(0,body.anchor.length))
  const packet=garmentInput(body,frames,parts)
  const {read,stats}=await solveGarments(packet,undefined,value=>progress?.(share+(1-share)*value),rebuild)
  for(let k=0;k<samples.length;k++){
    const s=samples[k],layers=[]
    const tree=bodyColliders(body,{positions:frames[k]})[0].tree
    for(const [i,{cloth,display,slots,pattern}] of parts.entries()){
      const slot=slots[s.id]
      read(i,k,cloth.positions)
      measurePattern(cloth,pattern.positions)
      display.sync(tree,layers)
      layers.push(cloth)
      s.positions[6+slot].set(display.attrs.position)
      s.strain[slot].set(display.attrs.strain)
    }
  }
  return stats
}
