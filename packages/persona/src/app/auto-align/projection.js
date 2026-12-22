import {cameraDefaults} from '../reference-data.js'
import {standardLens} from '../../studio/optics.js'

// Search in inverse distance (zero is orthographic). Pitch changes the
// horizon. Evaluate both with the body locked to avoid explaining a lens
// change by rotating an arm or changing the length of a leg.
export function estimateCamera(frame,pivot,score){
  if(!(frame>=.05&&frame<=100&&pivot>=0&&pivot<=5))return
  const base=score()
  let best=base,camera
  const seen=new Set()
  function trial(inverse,pitch){
    if(inverse<=0||inverse>.4||Math.abs(pitch)>16)return
    const focal=Math.round(standardLens.defaults[3]/(frame*inverse))
    const id=focal+':'+pitch
    if(focal<12||focal>250||seen.has(id))return
    seen.add(id)
    const lens={...cameraDefaults,ortho:false,pivot,frame,focal,pitch}
    const value=score(lens)
    if(value>best){best=value;camera=lens}
  }
  for(const d of [8,5,3.5,2.5])for(const pitch of [0,-8,8])trial(1/d,pitch)
  if(!camera||best<base+.005)return
  for(const step of [.05,.025,.0125]){
    const inverse=standardLens.defaults[3]/(frame*camera.focal),pitch=camera.pitch
    for(const sign of [-1,1]){
      trial(inverse+sign*step,pitch)
      trial(Math.min(.4,inverse),pitch+sign*step*80)
    }
  }
  // Refine modest off-axis captures only with evidence beyond pixel noise.
  // Never override an explicitly chosen camera (guarded by the caller).
  if(best>base+.012){
    const straight=camera
    for(const yaw of [-6,-3,3,6]){
      const candidate={...straight,yaw}
      const value=score(candidate)-.0005*Math.abs(yaw)
      if(value>best){camera=candidate;best=value}
    }
    return camera
  }
}
