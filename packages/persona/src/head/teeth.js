// Values are deformation weights, independent of the temporary inspection pose.
import {toothModes} from './catalog.js'
const nativeKeys={
  length:'ToothLength',spacing:'ToothSpacing',upperShift:'UpperShift',lowerShift:'LowerShift',
  overbite:'Overbite',overjet:'Overjet',wear:'WornDown',canine:'Polycanine',
  recession:'RecedingGums',narrow:'Narrowness',variation:'Variation',jawOpen:'JawOpen'
}
const clamp=(v,min=0,max=1)=>Math.fround(Math.max(min,Math.min(max,+v||0)))
export function nativeTeeth(source={}){
  return Object.fromEntries(Object.keys(nativeKeys).filter(k=>source[nativeKeys[k]]!=null).map(k=>[k,source[nativeKeys[k]]]))
}
export function toothWeights(teeth={}){
  const w=new Float32Array(23)
  for(const [id,,a,b] of toothModes){
    const v=clamp(teeth[id],a>=0||id==='overjet'?-1:0)
    if(a>=0&&v<0)w[a]=-v
    else w[b]=v
  }
  const amount=clamp(teeth.variation)
  // Version 4 projects could address any one character and mix it with
  // the archetype. Preserve these explicit choices until Variation is edited.
  if(teeth.variant!=null)w[14+Math.round(clamp(teeth.variant,1,8))]=amount
  else{
    const step=amount*8,low=Math.floor(step),high=step-low
    if(low!==0&&1-high>1e-8)w[14+low]=1-high
    if(low!==8&&high>1e-8)w[15+low]=high
  }
  return w
}
