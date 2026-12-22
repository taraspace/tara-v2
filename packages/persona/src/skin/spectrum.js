// Scott Prahl, OMLC (Gratzer/Kollias). Molar extinction, 400–700 nm by 10 nm.
// https://omlc.org/spectra/hemoglobin/summary.html
const oxy=[266232,466840,480360,246072,102580,62816,44480,33209.2,26629.2,23684.4,20932.8,20035.2,24202.4,39956.8,53236,43016,32613.2,44496,50104,14400.8,3200,1506,942,610,442,368,319.6,294,277.6,276,290]
const deoxy=[223296,303956,407560,528600,413280,103292,23388.8,16156.4,14550,16684,20862,25773.6,31589.6,39036.4,46592,53412,53788,45072,37020,28324.4,14677.2,9443.6,6509.6,5148.8,4345.2,3750.12,3226.56,2795.12,2407.92,2051.96,1794.28]
// Asymmetric analytic CIE fits (Wyman et al.) and Donner/Jensen pigment laws.
// Equal-energy illuminant. All distances below are in millimetres.
const bands=oxy.map((o,i)=>{
  const w=400+10*i
  const bell=(m,a,b)=>Math.exp(-.5*((w-m)*(w<m?a:b))**2)
  const x=1.056*bell(599.8,.0264,.0323)+.362*bell(442,.0624,.0374)-.065*bell(501.1,.049,.0382)
  const y=.821*bell(568.8,.0213,.0247)+.286*bell(530.9,.0613,.0322)
  const z=1.217*bell(437,.0845,.0278)+.681*bell(459,.0385,.0725)
  return {x,y,z,eu:6.6e10*w**-3.33,ph:2.9e14*w**-4.75,o,h:deoxy[i]}
})
function integrate(melanin,pheo,depth,blood,oxygen){
  let X=0,Y=0,Z=0
  for(const {x,y,z,eu,ph,o,h} of bands){
    const epidermis=2*depth*melanin*(eu+(ph-eu)*pheo)
    const dermis=blood*(h+(o-h)*oxygen)*(Math.LN10*150/645000)
    // Short and long optical paths limit saturation in the blue band.
    const r=Math.exp(-epidermis)*(.37*Math.exp(-.42*dermis)+.63*Math.exp(-2.4*dermis))
    X+=x*r;Y+=y*r;Z+=z*r
  }
  return [3.2406*X-1.5372*Y-.4986*Z,-.9689*X+1.8758*Y+.0415*Z,.0557*X-.204*Y+1.057*Z]
}
// Relative to the selected albedo, not an inverse fit of a person's anatomy.
export function spectralGain(s,red){
  const m=.036+.145*(1-red)**3
  const ref=integrate(m,.18,.08,.012,.76)
  const mel=s.skinMelanin/100
  const rgb=integrate(m+(mel<0?m*.98:.32)*mel,s.skinPheo/100,s.skinEpidermis/1000,s.skinBlood*.012/35,s.skinOxygen/100)
  const warmth=s.skinWarmth*.003,olive=s.skinOlive*.002
  const tint=[warmth-.45*olive,olive,-warmth-.55*olive]
  // The input swatch already includes wavelength-dependent absorption.
  // Compress additional chroma in log space as optical depth grows, to
  // avoid orange clipping and the inverse blue cast at the light end.
  const ratio=rgb.map((v,i)=>Math.log(Math.max(.006,v/ref[i])))
  const mean=.27*ratio[0]+.63*ratio[1]+.10*ratio[2]
  const chroma=.56/(1+.64*Math.abs(mean))
  return ratio.map((v,i)=>Math.exp(mean+chroma*(v-mean)+tint[i]))
}
