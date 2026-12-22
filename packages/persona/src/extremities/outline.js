import {controlsFor,toes} from './controls.js'

// Assign the welded skin once. Combined influence across both phalanges
// includes the distal bend but excludes ambiguous samples in the toe webs.
const sites=new WeakMap()
function footSite(body,side){
  const {anchor,jointNames,offsets,jointIds,weights}=body
  if(!sites.has(anchor))sites.set(anchor,{})
  const feet=sites.get(anchor)
  if(feet[side])return feet[side]
  const suffix=side==='left'?'_l':'_r'
  const joint=name=>3*jointNames.indexOf(name+suffix)
  const owner=jointNames.map(name=>name.endsWith(suffix)?toes.indexOf(name.split('_')[0]):-1)
  const digits=toes.map(id=>({base:joint(id+'_01'),vertices:[]}))
  const sum=new Float32Array(toes.length)
  for(let i=0;i<anchor.length/3;i++){
    if(anchor[3*i+1]>.247)continue
    sum.fill(0)
    for(let j=offsets[i];j<offsets[i+1];j++){
      const d=owner[jointIds[j]]
      if(d>=0)sum[d]+=weights[j]
    }
    for(let d=0;d<digits.length;d++)if(sum[d]>.55)digits[d].vertices.push(i*3)
  }
  return feet[side]={foot:joint('foot'),ball:joint('ball'),digits}
}

// Measure all five tips along the same horizontal foot axis as Feet → Measure.
// A posed toe can curl behind its neighbor without changing this outline.
export function toeLine(body,model,side){
  const {foot,ball,digits}=footSite(body,side)
  const {restPositions:p,restJoints:j}=model
  const x=j[ball]-j[foot],z=j[ball+2]-j[foot+2]
  const scale=1000/Math.hypot(x,z)
  const project=(a,k)=>((a[k]-j[foot])*x+(a[k+2]-j[foot+2])*z)*scale
  const settings=controlsFor(model.digits,side,'shape')
  let first
  return digits.map(({vertices,base},d)=>{
    let reach=-Infinity
    for(const k of vertices)reach=Math.max(reach,project(p,k))
    first??=reach
    // Sculpt scales each ray about its own MTP. Undo its existing scale
    // for a local drag estimate, then remeasure the actual edited surface.
    const length=settings?.[toes[d]+'Length']??0
    const mmPerPercent=(reach-project(j,base))/(100+length)
    return {lead:reach-first,reach,mmPerPercent}
  })
}
