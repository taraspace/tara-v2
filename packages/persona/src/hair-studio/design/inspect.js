import {N,stride} from '../curves.js'
import {scalpOrigin} from '../scalp-field.js'

const mm=value=>Math.round(value*10000)/10+0

// Compare the same allocated guide IDs at the same stations before and
// after edits, binding and wardrobe contact. This is not a fidelity score.
export function inspectLocks({base,styled},groups){
  const mean=(data,guides,j,d)=>guides.reduce((s,id)=>s+data[id*stride+j*3+d],0)/guides.length
  return groups.map(({name,guides})=>{
    let peak=0,station=0,tipDelta
    const points=Array.from({length:N},(_,j)=>{
      const center=[0,1,2].map(d=>mean(styled.out,guides,j,d))
      const delta=center.map((v,d)=>v-mean(base.src,guides,j,d))
      const distance=Math.hypot(...delta)
      if(distance>peak){peak=distance;station=j}
      if(j===N-1)tipDelta=delta.map(mm)
      return center.map((v,d)=>mm(v-scalpOrigin[d]))
    })
    return {name,points,tipDelta,peakMm:mm(peak),station}
  })
}
