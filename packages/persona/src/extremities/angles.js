import {templateFor} from '../posing/templates.js'
import {smooth,clamp} from '../math/mesh.js'
import {controlsFor,fingers,toes} from './controls.js'

// When an inward splay reaches its neighbour, let the adjacent free rays
// follow. Keep explicitly keyed rays authoritative. The ratio compensates
// for the different phalanx lengths, so the tip gap remains nearly constant.
function support(angles,lengths,slack){
  const projected=angles.slice()
  for(const [index,value] of angles.entries()){
    if(!value)continue
    const direction=Math.sign(value)
    let displacement=Math.abs(value)*lengths[index]
    for(let i=index+direction;i>=0&&i<angles.length;i+=direction){
      if(angles[i])break
      displacement-=slack*Math.min(lengths[i],lengths[index])
      if(displacement<=0)break
      if(Math.abs(projected[i])*lengths[i]<displacement)projected[i]=direction*displacement/lengths[i]
    }
  }
  return projected
}

// A spread pushes a chain of neighbours until the end of the foot.
// Resist it continuously with the strongest opposing request in its path.
// A tiny angle crossing zero must never switch a whole chain on or off.
function toeSupport(angles){
  const result=angles.map((angle,i)=>{
    if(!angle)return 0
    const direction=Math.sign(angle)
    let opposing=0
    for(let j=i+direction;j>=0&&j<angles.length;j+=direction){
      opposing=Math.max(opposing,-direction*angles[j])
    }
    return angle*smooth(Math.abs(angle),0,opposing)
  })
  // Opposing requests cancel at equal strength. The remaining pushes
  // cannot cross, so a sweep each way preserves the original tip clearance.
  for(let i=1;i<result.length;i++){
    if(result[i-1]>0)result[i]=Math.max(result[i],1.23*result[i-1])
  }
  for(let i=result.length-2;i>=0;i--){
    if(result[i+1]<0)result[i]=Math.min(result[i],1.30*result[i+1])
  }
  return result
}

// Positive Z curls fingers toward the palm and lifts toes off the sole.
// The two phalanges of a toe use opposite signs for extension and flexion.
export function digitAngles(settings={},base,poseId,amount=1){
  const result={...base}
  let dirty=false
  for(const [side,tag] of [['left','_l'],['right','_r']]){
    const c=controlsFor(settings,side,'pose')
    if(!c)continue
    if(c.pinch){
      const target={thumbSpread:7,thumbRoll:-15,thumbBase:9,thumbIp:7,thumbMcp:9,indexMcp:30,indexPip:53,indexDip:17,middleMcp:10,ringMcp:14,pinkyMcp:18,palmCup:24}
      for(const key in target)c[key]+=target[key]*c.pinch*.01
    }
    function add(name,x,y,z){
      if(!x&&!y&&!z)return
      name+=tag
      const prior=result[name]??[]
      result[name]=[x+(prior[0]??0),y+(prior[1]??0),z+(prior[2]??0)]
      dirty=true
    }
    add('hand',c.wristTurn,c.wristDeviation,c.wristFlex)
    const grip=c.grip/100,spread=c.fingerSpread/100,cup=c.palmCup/100,opp=Math.max(c.opposition/100,.90*grip)
    // Lead the curling index slightly, then settle over the index once
    // its distal pad has passed the thumb on the way into a fist.
    const arc=4.25*smooth(.59,.76,grip)*smooth(.99,.87,grip)
    add('thumb_01',c.thumbRoll-24*opp,c.thumbSpread+19*opp+4.2*grip*grip+arc,c.thumbBase+14*opp)
    add('thumb_02',0,0,c.thumbMcp+9*grip+13*opp)
    add('thumb_03',0,0,c.thumbIp+14*grip+5*opp)
    const close=smooth(.74,1,grip)
    const ease=({t:.88,study:.38,relaxed:.38,reach:.75,squat:.56,contrapposto:.21}[templateFor(poseId)?.base??poseId]??0)*amount
    const tilts=support(fingers.slice(1).map(id=>-c[id+'Spread']),[88,96,92,70],1.85)
    for(let k=1;k<fingers.length;k++){
      const id=fingers[k],i=k-1
      // Keep the grip consistent across base poses with pre-opened hands.
      const opening=ease*Math.min(1,Math.max(grip*3,Math.abs(c[id+'Mcp'])/18,Math.abs(c[id+'Pip'])/22))
      add(id+'_metacarpal',0,0,c[id+'Base']+[0,1,6,11][i]*cup)
      add(id+'_01',c[id+'Roll']+[-1,0,1,6][i]*close,-tilts[i]+[11,3,-5,-15][i]*(spread+grip*.46+.08*close),c[id+'Mcp']+[45,45,43,42][i]*grip+[4,5,4,4][i]*close+opening*[10,15,18,12][i])
      add(id+'_02',0,0,c[id+'Pip']+[62,57,53,57][i]*grip+16*close+opening*[15,20,25,20][i])
      add(id+'_03',0,0,c[id+'Dip']+[40,44,42,41][i]*grip+16*close+opening*[3,4,5,4][i])
    }
    add('foot',c.ankleTurn,c.ankleRoll,c.ankleFlex)
    add('ball',c.ballRoll,c.ballTurn,c.ballFlex)
    const curl=c.toeCurl/100,fan=c.toeFan/100,lift=c.toeLift/100
    const splays=toeSupport(toes.map(id=>c[id+'Spread']))
    let flex=0
    for(const id of toes){
      const base=Math.abs(c[id+'Mtp']),tip=Math.abs(c[id+'Ip'])
      // A light individual tap leaves all other rays still. In deep flexion
      // the toes fan just enough to clear adjacent pads.
      const action=smooth(11,18,Math.max(base,tip))*Math.max(base/42,tip/30)
      flex=Math.max(flex,action,Math.abs(c[id+'Roll'])/12)
    }
    const room=.62*Math.min(1,flex)
    for(const [i,id] of toes.entries()){
      // The gesture and individual joint sliders share a flexion budget.
      // Unbounded stacking can drive a folded ray back through the sole.
      const mtp=c[id+'Mtp']+[37,35,32,28,24][i]*lift-[16,20,21,22,23][i]*curl
      const ip=c[id+'Ip']+[20,30,33,35,35][i]*curl-4*lift
      add(id+'_01',c[id+'Roll'],splays[i]+[-9,-4,0,5,11][i]*Math.max(0,fan+.33*Math.abs(curl)+.45*lift+room),clamp(mtp,i?-23:-32,63))
      add(id+'_02',0,0,-clamp(ip,-20,[60,43,43,42,37][i]))
    }
  }
  return dirty?result:base
}
