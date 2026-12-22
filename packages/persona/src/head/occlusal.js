// Local, signed coordinates. x increases toward the back of the mouth,
// z toward the cheek. A negative displacement raises a cusp into the bite.
const {exp,sin,cos,abs}=Math
const bell=x=>exp(-x*x)
function peak(x,z,a,b,w,d){
  const u=(x-a)/w,v=(z-b)/d
  return exp(-u*u-v*v)
}
function premolar(x,z,upper,first){
  const split=!upper&&!first
  const groove=upper?(first?-.04:.03):first?-.24:-.015
  const cheek=peak(x,z,first?(upper?-.035:.142):.033,upper?.641:.54,first?.535:.566,.431)
  const inner=split?
    .92*peak(x,z,-.295,-.46,.42,.43)+.72*peak(x,z,.41,-.48,.35,.38):
    (upper?.99:.72)*peak(x,z,first?-.15:.04,first?-.43:-.49,.54,.405)
  // The central valley branches into shallow pits at the marginal ridges.
  const valley=groove-.065*sin(4.3*x+.41)+.11*x*x
  const pits=peak(x,z,-.56,groove,.115,.165)+peak(x,z,.50,groove+.04,.13,.14)
  const channel=bell((z-valley)/.090)*bell(x*1.61)
  const branch=split?bell((x-.10+.081*sin(z*6))/.083)*bell((z+.40)/.33):0
  const ridges=.26*bell((abs(x)-.76)/.119)*bell((z+.03)/.53)
  const twigs=bell((z-valley-.77*(abs(x)-.46))/.084)*bell((abs(x)-.50)/.24)
    +bell((z-valley+.86*(abs(x)-.51))/.084)*bell((abs(x)-.54)/.23)
  const fissure=.35*channel+.245*branch+.237*pits+.16*twigs
  return [(upper?1.49:1.36)*cheek+1.37*inner+ridges,fissure]
}
function molar(x,z,upper,first){
  const five=!upper&&first
  let ridges,fissure
  if(upper){
    const oblique=z-.88*x+.054
    const sulcus=.09+.18*x+.04*sin(7*x)
    // Broad mesiolingual cusp and the ridge crossing the inner table.
    ridges=1.29*peak(x,z,-.407,.57,.366,.424)+1.19*peak(x,z,.415,.48,.374,.41)
      +1.50*peak(x,z,-.395,-.425,.466,.455)+(first?1.16:.63)*peak(x,z,.44,-.49,.351,.369)
      +.47*bell(oblique/.206)*bell(x/.39)
      +(first?.37:.12)*peak(x,z,-.54,-.76,.183,.162)
    const branches=bell((x-.015+.038*sin(7*z))/.082)*bell((z-.435)/.346)
      +bell((x-.20+.061*cos(z*7))/.103)*bell((z+.455)/.27)
    fissure=.399*bell((z-sulcus)/.086)*bell((x+.28)/.375)+.321*branches
      +.33*bell((z+.33-.63*x)/.082)*bell((x-.40)/.235)
      +.264*peak(x,z,-.18,.076,.115,.14)
      +.184*bell((z+.255-.75*x)/.082)*bell((x-.30)/.32)
      +.19*bell((z+.23+.66*x)/.082)*bell((x+.405)/.166)
  }else{
    // The first lower molar has a small fifth cusp at its distal end.
    ridges=1.27*peak(x,z,five?-.52:-.43,.51,.38,.45)
      +1.29*peak(x,z,five?.108:.43,.51,five?.348:.38,.416)
      +1.37*peak(x,z,-.424,-.48,.395,.397)
      +1.24*peak(x,z,.374,-.465,.431,.405)
    if(five)ridges+=1.028*peak(x,z,.685,.244,.30,.40)
    const valley=.042+.070*sin(6*x+.52)-.033*cos(10*x)-(five?.27:0)*Math.max(0,x)
    const fork=five?bell((x-.43+.12*z)/.077)*bell((z-.28)/.31):0
    const groove=bell((x+(five?.188:.005)+.053*sin(5.8*z))/.074)*bell((z-.47)/.40)
      +bell((x+.027-.046*cos(z*6))/.073)*bell((z+.424)/.36)
    fissure=.386*bell((z-valley)/.091)*bell(x*1.338)+.304*groove+.281*fork
      +.21*peak(x,z,-.089,.04,.156,.14)
  }
  ridges+=.30*bell((abs(x)-.75)/.135)*bell(z/.52)
  fissure+=.154*bell((abs(x)-.54-.24*abs(z))/.080)*bell(z/.40)
  const ridge=abs(.74*x)+(upper?.47:.64)*abs(z)
  ridges+=.116*bell((ridge-.49)/.131)*bell((abs(x)-.319)/.44)
  fissure+=.18*bell((abs(x)-.55+.47*abs(z))/.070)*bell(z/.348)
  return [ridges,fissure]
}
export function occlusal(i,upper,x,z,wear,rho,seed){
  const first=i===3||i===5
  const [height,groove]=i<5?premolar(x,z,upper,first):molar(x,z,upper,first)
  const relief=1-.85*wear
  const ripple=.056*sin(x*8.9+seed)*cos(z*7.1-seed)+.034*cos(13*z-x*3.4)
  const plane=1.035+.21*rho**6-(upper?.61:.48)*z+.10*x-.183*Math.max(0,z)**3
  return [plane+(ripple-height+groove)*relief,groove*relief]
}
