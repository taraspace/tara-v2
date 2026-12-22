// Old projects have no provenance. Treat every existing target as an artist pin.
// Keep estimates in targets for the native solver and for backwards compatibility.
export const estimated=(s,id)=>s.targets[id]!=null&&s.fitTargets?.[id]===s.targets[id]
export const pinned=(s,id)=>s.targets[id]!=null&&!estimated(s,id)
export function forgetEstimate(s,id){
  if(!s.fitTargets)return
  delete s.fitTargets[id]
  if(!Object.keys(s.fitTargets).length)delete s.fitTargets
}
export function fitBounds(value,bounds){
  return {...bounds,min:Math.min(value,bounds.min),max:Math.max(value,bounds.max)}
}
