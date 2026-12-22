import {Quaternion,Vector3} from 'three'
import {smooth} from '../sand-finish.js'

// Paired footwear is authored with the left shoe first, then its mirrored right.
// A rigid outsole follows the ankle. Blend the quarters toward the shin
// around that same pivot so a flexed ankle cannot pull apart the eyelets
// or stretch the bow across contact triangles on opposite sides of a fold.
export function pose(cut,ref,frame,body,positions){
  const p=new Vector3(),rotation=new Quaternion()
  const half=positions.length/2
  for(const side of [0,1]){
    const joint=name=>body.jointNames.indexOf(name+(side?'_r':'_l'))
    const foot=joint('foot'),shin=joint('calf_twist_01')
    const delta=i=>new Quaternion().fromArray(frame.rotations,i*4)
      .multiply(new Quaternion().fromArray(ref.rotations,i*4).invert())
    const sole=delta(foot),collar=delta(shin<0?joint('calf'):shin)
    const pivot=new Vector3().fromArray(ref.joints,foot*3)
    const ankle=new Vector3().fromArray(frame.joints,foot*3)
    const size=(ref.stature||169)/169
    for(let i=side*half;i<(side+1)*half;i+=3){
      p.fromArray(cut.positions,i).sub(pivot)
      const bend=smooth((p.y/size+.062)/.148)*(1-smooth((p.z/size-.052)/.094))
      rotation.copy(sole).slerp(collar,bend)
      p.applyQuaternion(rotation).add(ankle).toArray(positions,i)
    }
  }
}
