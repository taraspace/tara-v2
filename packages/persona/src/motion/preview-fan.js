// Hybrid keys optionally carry one unsigned spread byte per xyzt station.
// The whole track must agree on the layout, including all-zero poses.
export function validFan(fan,width){
  return fan instanceof Uint8Array&&fan.length>0&&fan.length*4===width
}
export function validFans(samples){
  if(samples[0]?.fan===undefined)return samples.every(s=>s?.fan===undefined)
  const width=samples[0].motion?.length
  return samples.every(s=>s?.motion?.length===width&&validFan(s?.fan,width))
}
