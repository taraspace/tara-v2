// Resolve only the landmarks exposed by the current editor layout.
export function availablePins(points,variant,hasSeparateHead=false){
  if(variant==='head')return points.filter(p=>p.region==='head')
  if(variant==='body'&&!hasSeparateHead)return points.filter(p=>p.region!=='head')
  return points
}
export function readPins(value,available){
  if(typeof value==='string')value=JSON.parse(value)
  if(value?.unit!==undefined&&value.unit!=='cm')throw Error('Load matching points in centimetres (cm).')
  const rows=Array.isArray(value)?value:value?.keypoints
  if(!Array.isArray(rows)||rows.length>available.length)throw Error('Choose a key point JSON file for this mesh.')
  const seen=new Set()
  return rows.map(p=>{
    const point=available.find(k=>k.index===p?.index||(p?.index==null&&k.name===p?.name))
    if(!point||seen.has(point.index))throw Error('Unknown or repeated template point.')
    const pos=p.position
    if(!Array.isArray(pos)||pos.length!==3||pos.some(v=>!Number.isFinite(v)||Math.abs(v)>1e5))
      throw Error('Each correspondence requires three coordinates in centimetres.')
    seen.add(point.index)
    return {index:point.index,position:pos.slice()}
  })
}
