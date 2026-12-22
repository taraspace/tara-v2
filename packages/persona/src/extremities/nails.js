import {Quaternion,Vector3} from 'three'
import {smooth} from '../math/mesh.js'

// Measurements in the last phalanx frame of the canonical welded body.
// Each row gives the axial start/end, transverse center/radius, and the
// height of the dorsal crest at the cuticle and free margin, in millimetres.
// The nail plate is continuous with the digit on this topology.
export const beds={
  thumb_03:[13.7,29.2,.95,6.6,4.4,3.4],
  index_03:[10.2,23.8,-.32,5.4,4.9,3.2],
  middle_03:[9.8,23.3,-.34,5.5,6.3,5.1],
  ring_03:[9.2,21.5,.32,5.1,6.3,5.9],
  pinky_03:[11.4,22.6,-.94,4.5,5.7,4.0],
  bigtoe_02:[12.7,28.8,-3.12,9.2,3.3,4.4],
  indextoe_02:[18.7,30.0,-.78,5.85,3.2,2.9],
  middletoe_02:[16.8,27.3,-1.04,5.25,4.1,3.6],
  ringtoe_02:[14.3,23.1,.51,4.51,1.9,.05],
  littletoe_02:[11.4,18.8,.42,3.85,2.5,.41]
}

export function createNailMask(data){
  const {anchor,jointNames,jointBase,jointRotation,offsets,jointIds}=data
  const mask=new Float32Array(anchor.length/3)
  const v=new Vector3()
  for(const [name,[start,end,center,radius,z0,z1]] of Object.entries(beds)){
    const toe=name.includes('toe')
    for(const s of [1,-1]){
      const joint=jointNames.indexOf(name+(s>0?'_l':'_r'))
      const origin=new Vector3().fromArray(jointBase,3*joint).multiplyScalar(.01)
      const inv=new Quaternion().fromArray(jointRotation,4*joint).conjugate()
      for(let i=0,k=0;i<mask.length;i++,k+=3){
        if(s*anchor[k]<=0||Math.abs(anchor[k]-origin.x)>.046||Math.abs(anchor[k+1]-origin.y)>.041)continue
        if(!jointNames[jointIds[offsets[i]]].startsWith(name))continue
        v.fromArray(anchor,k).sub(origin).applyQuaternion(inv).multiplyScalar(s*1000)
        const t=(v.x-start)/(end-start)
        if(t<-.12||t>1.12)continue
        const normal=toe?v.y:-v.y,crest=z0+t*(z1-z0)
        const side=(v.z-center)/radius
        const shape=Math.abs(2*t-1)**(t<.5?2.45:4.6)+Math.abs(side)**3.25
        const dorsal=smooth(-.76*radius,-.28*radius,normal-crest)
        mask[i]=smooth(1.65,.48,shape)*dorsal
      }
    }
  }
  return mask
}
