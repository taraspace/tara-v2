import {smooth} from '../math/mesh.js'

// In neutral model space, a given distance along the chest is not the same
// as the distance out from the midline. Weight by both depth and breadth
// to redistribute the anterior surface without widening the rib cage.
const bell=(x,center,radius)=>Math.exp(-(((x-center)/radius)**2))
export function contourWeights(x,y,z){
  const front=smooth(.006,.097,z)
  const rear=smooth(.005,-.067,z)
  const upper=front*bell(y,1.245,.078)
  const outer=bell(x,.125,.056)
  const side=bell(x,.149,.045)
  const middle=bell(x,.051,.045)
  const lower=front*bell(y,.821,.091)
  const rump=rear*bell(y,.866,.09)
  const lateral=bell(x,.114,.066)
  const hip=bell(x,.157,.053)*(bell(y,.878,.061)-.56*bell(y,.963,.055))
  // Keep the lower ribs anchored while rolling the high posterior corner
  // down and forward. Blend over the neck boundary even on the midline.
  const scapula=smooth(.017,-.099,z)*smooth(.21,.096,x)*smooth(1.269,1.424,y)*smooth(1.49,1.415,y)
  return {
    scapula,drop:scapula*smooth(1.337,1.424,y),
    foldLift:bell(x,.187,.021)*bell(y,1.246,.015)*bell(z,-.03,.049)*smooth(.225,.206,x),
    line:smooth(1.345,1.422,y)*smooth(1.468,1.435,y)*bell(x,.145,.038),
    blade:rear*bell(y,1.432,.069)*smooth(.202,.089,x)*smooth(1.465,1.425,y),
    collar:front*smooth(1.449,1.389,y)*bell(y,1.372,.091)*(.66+.34*bell(x,.091,.108)),
    fold:front*bell(x,.13,.048)*bell(y,1.275,.071),
    arc:front*bell(x,.1,.071)*(bell(y,1.284,.05)-.69*bell(y,1.22,.036)),
    lower:front*bell(x,.065,.099)*bell(y,1.184,.036),
    sternum:front*bell(x,0,.042)*bell(y,1.197,.064),
    sidewall:front*bell(x,.136,.040)*bell(y,1.211,.049),
    underside:front*bell(x,.086,.052)*bell(y,1.207,.036),
    ribs:front*bell(y,1.175,.061)*bell(x,.062,.103),
    cup:upper*(outer-.45*middle),
    cupBreadth:upper*bell(x,.078,.074)*smooth(0,.059,x),
    side:side*front*bell(y,1.234,.105),
    high:front*bell(y,1.293,.06)*bell(x,.088,.093),
    pelvis:lower*bell(x,.069,.049)-.16*front*bell(x,.017,.056)*bell(y,.86,.076),
    round:rump*(lateral-.55*bell(x,.041,.051)),
    thigh:rear*bell(y,.762,.061)*bell(x,.091,.064),
    flank:hip*smooth(.011,.073,z),
    lumbar:rear*bell(y,.924,.07)*bell(x,.05,.094)
  }
}
export function shapeContours(pt,p,values){
  const {i,contours:w}=pt
  p[i+2]+=w.scapula*values.scapula
  p[i+1]-=.46*w.drop*values.scapula
  if(pt.backOnly)return
  const {bustRound,hipRound,hipBlend}=values
  p[i]+=Math.sign(p[i])*((.42*w.cupBreadth+.21*w.side)*bustRound-.43*hipBlend*w.flank)
  // Lift the inner sleeve along the local normal of the A-pose arm.
  p[i]+=Math.sign(p[i])*.78*w.foldLift*values.underarm
  p[i+1]+=.62*w.foldLift*values.underarm
  p[i+1]+=.42*w.sidewall*bustRound+w.line*values.shoulderLine
  p[i+2]+=w.blade*values.backArc
  p[i+2]+=values.chestSlope*(-w.collar+.41*w.fold)+values.bustCurve*(w.arc+.52*w.lower+.38*w.sternum-1.28*w.sidewall+.96*w.underside)
  p[i+2]+=(w.cup+.42*w.high+.52*w.ribs)*bustRound-(w.round+.42*w.thigh-.24*w.lumbar)*hipRound+
    (w.pelvis-.66*w.flank)*hipBlend
}
