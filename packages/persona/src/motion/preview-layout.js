// In mesh order, one dense mean absolute strain and then only the signed
// values on the rest ankle support. A bare or non-knit layout costs no keys.
export function knitLength(layout){
  let size=0
  for(const m of layout.meshes)if(m.waleIndices)size+=m.count+m.waleIndices.length
  return size
}

// A corrupt body key cannot be repaired by loading a different hair track.
// Validate the topology once per layout, not for every interpolated frame.
export function validKnitTrack(samples,layouts){
  if(!Array.isArray(layouts)||!layouts.length||!Array.isArray(samples)||!samples.length)return false
  const sizes=[]
  for(const layout of layouts){
    if(!layout||layout.meshes!==undefined&&!Array.isArray(layout.meshes))return false
    for(const mesh of layout.meshes??[]){
      if(!mesh)return false
      const {attributes,count,waleIndices:ids}=mesh
      if(attributes?.waleStrain||attributes?.knitMagnitude)return false
      if(ids===undefined)continue
      if(!(ids instanceof Uint32Array)||!Number.isInteger(count)||count<=0||
         attributes?.strain?.itemSize!==1||attributes.strain.array?.length!==count)return false
      for(let i=0;i<ids.length;i++)if(ids[i]>=count||i&&ids[i]<=ids[i-1])return false
    }
    sizes.push(layout.meshes?knitLength(layout):0)
  }
  return samples.every(s=>{
    if(!s)return false
    const n=sizes[s.id??0]
    if(n===0)return s.knit===undefined
    return s.id!=null&&s.knit instanceof Float32Array&&s.knit.length===n&&
      layouts[s.id].meshes.every((m,i)=>!m.waleIndices||
        s.positions?.[6+i]?.length===m.count*3&&s.strain?.[i]?.length===m.count)
  })
}

function equal(a,b){
  if(a===b)return true
  if(!a||!b||a.constructor!==b.constructor||a.length!==b.length)return false
  for(let i=0;i<a.length;i++)if(a[i]!==b[i])return false
  return true
}
function sameMesh(a,b){
  if(a.renderOrder!==b.renderOrder||a.castShadow!==b.castShadow||!equal(a.dyed,b.dyed))return false
  if(a.id!==b.id||!equal(a.tearIds,b.tearIds)||a.count!==b.count||!equal(a.regions,b.regions)||!equal(a.index,b.index)||
     !equal(a.waleIndices,b.waleIndices)||a.groups?.length!==b.groups?.length)return false
  if(a.groups?.some(({start,count,materialIndex},i)=>{
    const g=b.groups[i]
    return start!==g.start||count!==g.count||materialIndex!==g.materialIndex
  }))return false
  const x=a.attributes??{},y=b.attributes??{}
  if(Object.keys(x).length!==Object.keys(y).length)return false
  for(const key in x){
    if(!y[key]||x[key].itemSize!==y[key].itemSize||x[key].array?.length!==y[key].array?.length||
       x[key].array?.constructor!==y[key].array?.constructor)return false
  }
  // A refit can have the same triangle count but bind to different rest
  // points. Neither the seam nor an opening may slide across a section.
  // UVs and vertex colours belong to the layout, including non-knit meshes.
  // Strain changes with each sample and must not split an otherwise stable layout.
  return equal(x.ankleRest?.array,y.ankleRest?.array)&&equal(x.uv?.array,y.uv?.array)&&
    equal(x.color?.array,y.color?.array)&&(!a.waleIndices||
    equal(x.tearSupport?.array,y.tearSupport?.array)&&equal(x.damage?.array,y.damage?.array))
}
export function samePreviewLayout(a,b){
  return a===b||equal(a.mask,b.mask)&&equal(a.weights,b.weights)&&
    a.meshes.length===b.meshes.length&&a.meshes.every((mesh,i)=>sameMesh(mesh,b.meshes[i]))
}
