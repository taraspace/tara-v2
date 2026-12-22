const n=24049
const headLabels=[
  'Nose tip','Nose bridge','Brow ridge','Left cheek','Right cheek',
  'Right outer eye','Right upper lid','Right inner eye','Right lower lid','Right outer lid fold','Right mid lid fold','Right inner lid fold',
  'Left inner eye','Left upper lid','Left outer eye','Left lower lid','Left outer lid fold','Left mid lid fold','Left inner lid fold',
  'Right smile line','Right lip corner','Left lip corner','Left smile line','Right upper lip','Left upper lip','Right lower lip','Left lower lip',
  'Right nose crease','Right nostril','Left nostril','Left nose crease','Chin crease','Front chin','Lower chin','Under chin',
  'Lower throat','Right neck','Left neck','Right jaw','Right jaw angle','Right earlobe','Right helix','Right ear tip','Right upper ear','Right ear root','Right tragus','Right lower ear',
  'Left jaw','Left jaw angle','Left earlobe','Left helix','Left ear tip','Left upper ear','Left ear root','Left tragus','Left lower ear',
  'Occiput','Nape','Crown'
]
export const pointLabel=p=>p.region==='head'?headLabels[+p.name.slice(1)-1]||p.label:p.label
// Approximate display only. The actual head fit starts from the key point
// registration or an explicitly pre-aligned input, never this box estimate.
export function approximateHead(b,scan,extent,aligned){
  if(aligned)return {positionsCm:b.base,scale:1,translationCm:new Float32Array(3)}
  const source=extent(b.base.subarray(0,n*3)),target=extent(scan)
  const scale=target.span[1]/source.span[1]
  const offset=Float32Array.from([0,1,2],i=>(target.lo[i]+target.hi[i]-scale*(source.lo[i]+source.hi[i]))*.5)
  return {positionsCm:b.base.map((v,i)=>v*scale+offset[i%3]),scale,translationCm:offset,estimate:true}
}
export function selectSection(indices,head){
  const out=[]
  const inside=head?i=>i<n:i=>i>=n
  for(let i=0;i<indices.length;i+=3)if(inside(indices[i])&&inside(indices[i+1])&&inside(indices[i+2]))
    out.push(indices[i],indices[i+1],indices[i+2])
  return new Uint32Array(out)
}
