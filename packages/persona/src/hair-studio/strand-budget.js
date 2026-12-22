// Each instance is a two-triangle strip. The address uses 19 knot bits
// and 10 phase/length bits. Bit 30 selects a view-independent 3D bend.
export const portraitBudget=149000,movingBudget=249000
export const spatialBend=1<<30,groups=256
export const pixelsPerMetre=1750
export const firstFiber=group=>(group*97)%groups

// Switching whole fibers keeps cut boundaries connected. Both plans
// partition the same fibers into the same groups. Start at the largest
// cumulative increase so that no partial swap draws more than the larger
// endpoint, even when the two views have disjoint visible sections.
export function swapOrigin(a,b){
  let first=0,peak=0
  for(let i=1;i<groups;i++){
    const d=b[i]-a[i]
    if(d>peak){first=i;peak=d}
  }
  return first
}

// The packed arch coefficients always use the original reference units.
// Projected size changes the visibility grid and span quota, never the codec.
export function strandScale(density){
  return Math.max(.28,Math.min(2.4,density/pixelsPerMetre))
}
export function spanBudget(scale,moving){
  const base=moving?movingBudget:portraitBudget
  return Math.min(movingBudget,Math.round(base*Math.pow(scale,.58)))
}
export function sameScale(a,b){return Math.max(a,b)<=1.18*Math.min(a,b)}
