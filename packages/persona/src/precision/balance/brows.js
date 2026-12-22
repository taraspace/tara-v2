import {browStyle,browEnvelope} from '../../portrait/brows.js'
import {projector} from '../../portrait/attachment.js'

// The solid upper outline runs through (43,28), (136,58), (179,28)
// above the eye line. The lower outline starts at (52,14). Sample their
// overlap, stopping before the zero-width tip. Both sides use the same RF.
const stations=[.08,.22,.39,.56,.69,.81,.93]
const xs=[52,71,94,118,136,151,166]
const projectors=new WeakMap()
export function browSamples(data,look,head,anchor,frame){
  let bind=projectors.get(data)
  if(!bind)projectors.set(data,bind=projector(data,false,true))
  const m=Math.max(0,Math.min(1,.5+.5*(look.frame??-.85)))
  const b=browStyle(look,m,head.anatomy)
  const src=browEnvelope(b,stations),points=new Float32Array(src.length)
  bind(src)(points,{anchor})
  const out=[]
  for(let k=0;k<points.length;k+=6){
    const x=xs[(k/6)%xs.length],sign=k<points.length/2?-1:1
    const upper=x<=136?28+30*(x-43)/93:58-30*(x-136)/43
    const lower=x<=93?14+13*(x-52)/41:x<=136?27+14*(x-93)/43:41-13*(x-136)/43
    const top=points[k+1]*1000,bottom=points[k+4]*1000
    out.push({x:500*(points[k]+points[k+3]),top,bottom,
      tx:frame.x+sign*frame.unit*x,upper:frame.y+upper*frame.unit,lower:frame.y+lower*frame.unit})
  }
  return out
}
export function browErrors(samples,enabled){
  const out=[]
  const add=(group,distance,weight)=>out.push({group,distance,weight})
  for(const {x,top,bottom,tx,upper,lower} of samples){
    // Centre and thickness separate the two edits even on a tilted brow.
    if(enabled.has('brows')){
      add('brows',x-tx,.48)
      add('brows',.5*(top+bottom-upper-lower),1.05)
    }
    if(enabled.has('thickness'))add('thickness',top-bottom-(upper-lower),.68)
  }
  return out
}
