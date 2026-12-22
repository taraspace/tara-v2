import {smooth} from '../math/mesh.js'

export const profileOffsets={
  waistDepth:['Waist forward',-22,22],
  lumbarCurve:['Lumbar arch',-14,14],
  thighDepth:['Upper thigh forward',-20,20],
  seatBlend:['Seat to thigh',-12,12],
  shoulderDepth:['Shoulder forward',-16,16],
  shoulderRoot:['Shoulder attachment',-10,12],
  neckBlend:['Nape transition',-10,10]
}

const bell=(x,r)=>Math.exp(-((x/r)**2))
// Work in the unposed body. Use the same centerline field for skin and
// joints, but keep the local rear surface corrections off the skeleton.
export function profileField(data,rest,config){
  if(!Object.keys(profileOffsets).some(id=>config[id]))return
  function value(id){
    const [,min,max]=profileOffsets[id]
    return Number.isFinite(config[id])?Math.max(min,Math.min(max,config[id])):0
  }
  const waist=value('waistDepth'),arch=value('lumbarCurve')
  const thigh=value('thighDepth'),seat=value('seatBlend')
  const shoulder=value('shoulderDepth'),root=value('shoulderRoot'),nape=value('neckBlend')
  const height=id=>rest.joints[3*data.jointNames.indexOf(id)+1]*1000
  const hip=height('thigh_l'),leg=hip-height('calf_l'),trunk=height('neck_01')-hip
  if(!(leg>100&&trunk>150))return
  return (y,z,arm,ax,ay,joint)=>{
    const core=1-arm
    const up=(y-hip)/trunk,down=(hip-y)/leg
    let dz=shoulder*arm
    if(waist)dz+=waist*core*bell(up-.18,.15)
    if(thigh)dz+=thigh*core*bell(down-.44,.22)
    if(!joint){
      const rear=smooth(4,-67,z)
      if(arch)dz+=arch*rear*core*bell(up-.29,.21)
      if(seat)dz-=seat*rear*core*bell(down-.30,.115)*smooth(.008,.07,ax)
      if(nape)dz-=nape*rear*bell(ay-1.416,.052)*smooth(.16,.055,ax)
      if(root)dz+=root*bell(ax-.16,.066)*bell(ay-1.355,.075)*Math.tanh((z+15)/40)
    }
    return dz
  }
}
