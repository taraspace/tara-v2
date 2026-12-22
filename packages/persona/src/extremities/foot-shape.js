import {smooth,clamp} from '../math/mesh.js'

// Work on the transient control snapshot. Multipliers never overwrite an
// artist's individual settings. Reuse the native length/width operators so
// joints, nail beds, fold compensation and the spacing reserve all agree.
export function footProportions(c,toes){
  if(!c||!(c.footFat||c.toesLength||c.toesFullness||c.toesPulp))return c
  const values={...c}
  const scale=(key,gain,min,max)=>{
    if(gain)values[key]=clamp(c[key]+(100+c[key])*.01*gain,min,max)
  }
  for(const toe of toes){
    scale(toe+'Length',c.toesLength,-22,24)
    scale(toe+'Width',c.toesFullness+.025*c.footFat,-20,20)
    scale(toe+'Depth',c.toesFullness+.05*c.footFat,-18,22)
    scale(toe+'PulpWidth',c.toesPulp+.025*c.footFat,-20,32)
    values[toe+'Pad']=clamp(c[toe+'Pad']+.038*c.toesPulp+.003*c.footFat,-1.5,2)
  }
  return values
}

const bell=x=>Math.exp(-x*x)

// Soft tissue around the heel, ankle and metatarsal heads. Coordinates
// follow the fitted ankle–ball axis and ankle height. Keep the floor,
// skeleton, toe webs and upper leg fixed and blend over the Achilles.
export function footPadding(c,across,axis,length){
  if(!(c.footFat||c.anklePadding||c.heelPadding||c.ballPadding))return
  const fat=c.footFat*.01
  const ankle=.55*fat+.01*c.anklePadding
  const heel=.55*fat+.01*c.heelPadding
  const ball=.55*fat+.01*c.ballPadding
  return (delta,h,t,u)=>{
    if(h>2.2||t>1.16)return
    const side=clamp(u/(length*.22),-1,1)
    const ankleBand=ankle*bell((h-1.12)/.55)*smooth(.36,.7,h)*smooth(2.2,1.55,h)*smooth(.56,.2,t)
    const cushion=heel*smooth(.84,.32,h)*smooth(.35,.02,t)
    const fore=ball*smooth(.57,.29,h)*smooth(.42,.84,t)*smooth(1.16,.92,t)
    const instep=fat*bell((t-.51)/.39)*smooth(1.16,.81,t)*smooth(1.27,.68,h)
    const support=smooth(0,.19,h)
    delta.addScaledVector(across,length*side*(.016*ankleBand+.021*cushion+.014*fore+.011*instep))
    delta.addScaledVector(axis,length*(.014*ankleBand*clamp(t*5,-1,1)-.021*cushion*smooth(-.04,-.29,t)))
    delta.y+=length*support*(.019*instep*smooth(.12,.58,h)+.013*fore+.009*cushion)
  }
}
