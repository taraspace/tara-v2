import {Color,MathUtils} from 'three'
import {defaultAccent} from './curves.js'

export const rootDefaults={rootColor:'#302522',rootLength:0,rootFeather:14}

// Brush deltas and the global slider are millimetres. Rest lengths are metres.
export function rootLength(groom,guide){
  return MathUtils.clamp((groom.rootLength??0)+(groom.rootOffsets?.[guide]??0),0,120)*.001
}

export function guideRootLengths(groom){
  if(groom.strandDetail!==true||!groom.rootOffsets?.some(Boolean))return
  return Float32Array.from(groom.rootOffsets,(_,i)=>rootLength(groom,i))
}

// A coverage card represents several fibers. Clamp each guide first so
// a negative brush stroke cannot cancel regrowth on a different guide.
export function lockRootLengths({fiberLocks,rig},fibers,roots){
  if(!roots)return
  const sum=new Float64Array(rig.parent.length),counts=new Uint32Array(sum.length)
  for(let i=0;i<fiberLocks.length;i++){
    const lock=fiberLocks[i]
    sum[lock]+=roots[fibers.ids[i]]
    counts[lock]++
  }
  for(let i=0;i<sum.length;i++)sum[i]/=counts[i]||1
  return sum
}

// Only painted lengths need the second field. A negative integer in the
// existing float channel carries two 12-bit values, with <0.015 mm error
// in the regrowth length. Ordinary weights in [0,1] retain full precision.
export function packDye(weight,length){
  if(length===undefined)return weight
  return -1-Math.round(length*(4095/.12))*4096-Math.round(weight*4095)
}

// Both game packet formats store linear color and lengths in metres.
export function rootMaterial(groom){
  if(groom.strandDetail!==true)return
  return {rootDye:new Color(groom.rootColor??rootDefaults.rootColor).toArray(),
    rootSpan:[(groom.rootLength??0)*.001,(groom.rootFeather??rootDefaults.rootFeather)*.001]}
}

// Grow out the same physical distance on a short fringe and a long lock.
// Coordinates are metres along the rest curve. Use a stable offset for
// each lock and a little extra feathering from one fiber to the next.
export const rootPigmentGLSL=`
// Pass rootSpan and the rest distance in metres. Cards use seed .5,
// fine fibers use a stable seed in [0,1]. All colors are linear RGB.
// In a Runtime archive with guideRootLengths, use the linked guide's
// length for lengths.x. Cards use the mean of their lock's fibers.
float hairGrowth(vec2 lengths,float arc,float id,float seed){
  float start=lengths.x*(.77+.32*fract(id*.618034)+.15*seed);
  return lengths.x<=0.?1.:smoothstep(start,start+lengths.y,arc);
}
vec3 hairPigment(vec3 tint,vec3 accent,float weight,vec3 rootDye,float grow){
  vec3 color=mix(tint,accent,weight);
  // Mix optical densities to hold the dark tones through the transition.
  if(grow>=1.)return color;
  if(grow<=0.)return rootDye;
  return exp(mix(log(max(rootDye,vec3(.0001))),log(max(color,vec3(.0001))),grow));
}
`

function blend(root,end,grow){
  return Math.exp(MathUtils.lerp(Math.log(Math.max(root,.0001)),Math.log(Math.max(end,.0001)),grow))
}

// CPU counterpart for vertex colors and Alembic samples. The returned
// Color is shared scratch storage, so callers can sample without allocation.
export function pigmentSampler(groom,tint){
  const accent=new Color(groom.accent??defaultAccent),color=new Color()
  if(groom.strandDetail!==true)return (weight,t)=>color.copy(tint).lerp(accent,weight*MathUtils.smoothstep(t,.14,.44))
  const root=new Color(groom.rootColor??rootDefaults.rootColor)
  const base=(groom.rootLength??0)*.001,feather=(groom.rootFeather??rootDefaults.rootFeather)*.001
  return (weight,t,arc,id,length=groom.rootOffsets?rootLength(groom,id):base)=>{
    color.copy(tint).lerp(accent,weight)
    if(!length)return color
    const start=length*(.845+.32*((id*.618034)%1))
    const grow=MathUtils.smoothstep(arc,start,start+feather)
    if(grow===1)return color
    if(!grow)return color.copy(root)
    return color.setRGB(blend(root.r,color.r,grow),blend(root.g,color.g,grow),blend(root.b,color.b,grow))
  }
}
