import {smooth} from '../math/mesh.js'
import {N,stride} from './curves.js'
import {scalpOrigin} from './scalp-field.js'

// Fitted guide positions use metres in the portrait frame. Follow the part
// supported by the head, stopping at the first exit so a loose curl cannot
// pin itself again. Limit the supported arc on loops and coiled styles.
const reach=.14,maxArc=.25
export function balancePins({out,holds,zones},section=0){
  const hits=[]
  for(let i=0;i<holds.length;i++){
    if(section&&zones[i]!==section)continue
    const start=i*stride
    let arc=0,previous=0,last=N-1
    for(let j=0;j<N;j++){
      const k=start+3*j
      const x=out[k]-scalpOrigin[0],y=out[k+1]-scalpOrigin[1],z=out[k+2]-scalpOrigin[2]
      if(j)arc+=Math.hypot(out[k]-out[k-3],out[k+1]-out[k-2],out[k+2]-out[k-1])
      const distance=Math.max(Math.abs(y)/reach,Math.hypot(x,z)/reach,arc/maxArc)
      if(distance>=1){
        // Interpolate between knots so adjacent guides release together.
        last=j?j-1+(1-previous)/(distance-previous):0
        break
      }
      previous=distance
    }
    if(last<=1||arc<1e-5)continue
    // Keep at least two mobile knots. Gradually release more of the length
    // for tips that hang below the nape and drape across the shoulders.
    const drop=scalpOrigin[1]-out[start+stride-2]
    const target=Math.min(last,N-3)/(N-1)*(1-.1*smooth(reach,2*reach,drop))
    // style() caps brush strength at 96% hold. Round up to the brush's
    // precision so a supported knot stays pinned after Float32 conversion.
    const weight=Math.ceil(target/.96*1000)/1000
    if(target>holds[i]&&Math.fround(weight*.96)>holds[i])hits.push([i,weight])
  }
  return hits.length?{op:'Pin',t:.5,delta:[0,0,0],hits}:null
}
