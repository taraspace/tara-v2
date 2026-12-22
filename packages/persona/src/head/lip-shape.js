// Cross sections in the welded template's rest frame. Positive y points
// towards the nose and positive z projects towards the viewer. The new
// fields share the anatomy layer's side weights and bind-space conversion.
const ease=t=>t<=0?0:t>=1?1:t*t*(3-2*t)
// Normalized cubic B-spline. A centre and half-width specify the support
// of each pad. Both slope and curvature vanish at the edge of the support.
function pad(t){
  const a=Math.abs(t)*2
  return a>=2?0:a>=1?.25*(2-a)**3:1-1.5*a*a+.75*a*a*a
}

// x is lateral distance in mm, d is signed distance above the resting
// seam in mm. u and l travel from the seam (0) to each outer border (1).
// Inner turns rotate the front of each lip toward the seam, tapering off
// before the wet contact. Shared motion of the seam keeps the seal intact.
export const lipProfiles=[
  ['upperCentrePad','Central pad volume',({x,u,d},v)=>{
    const w=pad(x/10)
    v.y=-.88*w*pad(d/7)
    v.z=1.9*w*pad((u-.45)/1.09)
  }],
  ['upperWingPad','Upper side pad volume',({x,u},v)=>{
    const w=pad((x-11)/13)
    v.y=.92*w*pad((u-.9)/1.2)
    v.z=1.75*w*pad((u-.55)/1.18)
  }],
  ['lowerPairPad','Lower paired pad volume',({x,l},v)=>{
    const w=pad((x-7.5)/12)
    v.y=-.93*w*pad((l-.86)/.94)
    v.z=2.1*w*pad((l-.56)/1.01)
  }],
  ['lowerCleft','Lower pad separation',({x,l},v)=>{
    const w=pad(x/6.7)
    v.y=.5*w*pad((l-.9)/.93)
    v.z=-1.25*w*pad((l-.56)/.9)
  }],
  ['upperConvexity','Upper roundness',({x,u},v)=>{
    // Ease off over the separate side pad, where a smile already draws
    // the thin lateral upper lip sharply back toward the oral cavity.
    v.z=1.42*pad((u-.5)/.8)*(1-.22*ease((x-5)/7))
  }],
  ['lowerConvexity','Lower roundness',({l},v)=>{
    v.z=1.7*pad((l-.53)/.76)
  }],
  ['lowerShelf','Lower lip shelf',({x,l},v)=>{
    // The ledge runs broadly across the centre before narrowing at the
    // corners. Lift the roll slightly as its leading face comes forward.
    const w=1-ease((x-7)/13)
    v.y=.46*w*pad((l-.99)/.69)
    v.z=1.6*w*pad((l-.89)/.65)
  }],
  ['lowerUndercut','Break below shelf',({x,below},v)=>{
    // below stays in millimetres so thinning the outer lip cannot squeeze
    // the transition to the chin into a crease a single triangle wide.
    v.z=-1.55*(1-ease((x-8)/13))*pad((below-3.4)/6.5)
  }],
  ['upperInnerRoll','Upper inner roll',({u},v)=>{
    const w=pad((u-.29)/.58)
    v.y=-.46*w
    v.z=.87*w
  }],
  ['lowerInnerRoll','Lower inner roll',({l},v)=>{
    const w=pad((l-.25)/.5)
    v.y=.57*w
    v.z=1.12*w
  }],
  // A broad swept seam can be adjusted independently of the central
  // tubercle. Both walls move together to avoid introducing a slit.
  ['sealWing','Outer seam curve',({x,d},v)=>{
    v.y=1.75*pad((x-14)/11)*pad(d/10)
  }],
  ['bowNotch','Central bow notch',({x,u},v)=>{
    v.y=-1.1*pad(x/5.7)*pad((u-1)/1.15)
  }],
  ['lipCornerTaper','Corner taper',({x,d},v)=>{
    const w=pad((x-19)/11)
    v.y=-.42*d*w*pad(d/13)
    v.z=-.75*w*pad(d/10)
  }]
]

// A full move is safe in isolation. Stacking inward roll, a negative pad
// and negative convexity on thin identities can fold the rim. Limit the
// combined travel continuously per lip and side, retaining the proportions
// of overlapping fields. Leave legacy sliders and the corner independent.
const groups=['upper','lower'].map(prefix=>lipProfiles.map(([id])=>id).filter(id=>id.startsWith(prefix)))
// Share the upper travel budget so the new curves cannot fold a side
// pad already stretched by a smile. The seam still moves as one strip.
groups[0].push('bowNotch','sealWing')
export function limitLipProfiles(side){
  if(!side)return side
  let result=side
  for(const keys of groups){
    const read=id=>Math.min(100,Math.max(-100,Number(side[id])||0))
    const span=Math.hypot(...keys.map(read))
    if(span<=100)continue
    const scale=(100+20*Math.tanh((span-100)/20))/span
    if(result===side)result={...side}
    for(const id of keys)result[id]=scale*read(id)
  }
  return result
}

// Evaluate the two rim heights from the existing vermilion edge loops.
// Hold the last section past each end as the deformation dies away.
const upper=[12104,6163,6155,6151,6094,6096,6099,6089,6085,6087,6093,6137,6139,6135]
const lower=[2878,3104,3103,3087,3088,3122,3091,3092,3093,3094,3100,3096,3097,3108]
export const lipRims={upper,lower}
function rim(a,ids,x){
  let i=1
  while(i<ids.length-1&&a[3*ids[i]]*1000<x)i++
  const s=3*ids[i-1],t=3*ids[i]
  const f=Math.min(1,(x*.001-a[s])/(a[t]-a[s]))
  return 1000*((1-f)*a[s+1]+f*a[t+1])-1600
}
export function lipSection(anchor,x,y,z){
  if(x>=26||y< -90||y> -39)return null
  // Follow the curved muzzle in depth. Exclude the back of the oral
  // cavity while allowing motion below the shelf. Fade at narrow ends.
  const access=ease((z+.021*x*x-111)/12)
  if(!access)return null
  const seam=-63.2-1.75*ease((x-7)/18)
  const d=y-seam,top=rim(anchor,upper,x),bottom=rim(anchor,lower,x)
  return {x,d,u:d/Math.max(5,top-seam),l:-d/Math.max(6,seam-bottom),
    below:bottom-y,weight:access*(1-ease((x-14)/12))}
}
