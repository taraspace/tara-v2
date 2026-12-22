// These are ranges for editing the target. A fitted value may lie outside.
export const bodyGroups={
  Global:[28,29,27,0],
  'Upper Torso':[21,23,14,1,2,3,20],
  'Lower Torso':[4,8,7],
  Neck:[10,9,24],
  Arms:[15,16,25,17,18,19,26],
  Legs:[6,11,12,13],
  Diagnostics:[22,5]
}
export const defaultRanges={scaleByHeight:true,unlock:false,multiplier:2.5,showMeasurements:true}
const lerp=([a,b],t)=>a+(b-a)*t
const bounded=(x,lo,hi)=>Math.max(lo,Math.min(hi,x))
const pair=r=>r && Number.isFinite(r.lower)&&Number.isFinite(r.upper)?[r.lower,r.upper]:null

function endpoints(c,id,probe){
  const fixed=Number.isFinite(c.minInputValue)&&Number.isFinite(c.maxInputValue)
  let min=c.minInputValue,max=c.maxInputValue
  let low=pair(c.minVariableInputRange),high=pair(c.maxVariableInputRange)
  if(low&&high){
    if(!fixed){min=low[0];max=high[1]}
  }else{
    if(!fixed)[min,max]=probe(id)
    low=[min,min];high=[max,max]
  }
  return {min,max,low,high,metric:c.type!=='Semantic',origin:fixed?'DNA':'global sweep'}
}
export function createRanges(data,shape){
  // Missing values are inferred by exercising each *global GUI* channel
  // separately at +5 and -5. A semantic score is a dot product on raw
  // channels, so the common case needs no extra surface evaluations.
  const {G,D,toRaw}=shape.fitter
  const sweep=new Map()
  function probe(id){
    if(!sweep.size){
      const missing=data.contours.map((c,i)=>({...c,id:i})).filter(c=>
        !(Number.isFinite(c.minInputValue)&&Number.isFinite(c.maxInputValue))&&
        !(pair(c.minVariableInputRange)&&pair(c.maxVariableInputRange)))
      for(const c of missing)sweep.set(c.id,[Infinity,-Infinity])
      const geo=missing.some(c=>c.type!=='Semantic')
      for(let g=G;g<D;g++)for(const amount of [5,-5]){
        const x=new Float64Array(D);x[g]=amount
        const raw=toRaw(x),m=geo?shape.evaluate({raw,x}):null
        for(const c of missing){
          let value=0
          if(c.type==='Semantic'){
            for(let k=0;k<c.weights.length;k++)value+=raw[k]*c.weights[k]
            value*=1.5
          }else value=m.values[c.id]
          const range=sweep.get(c.id)
          range[0]=Math.min(range[0],value);range[1]=Math.max(range[1],value)
        }
      }
    }
    return sweep.get(id)
  }
  const table=data.contours.map((c,id)=>endpoints(c,id,probe))
  const index=data.contours.findIndex(c=>c.name.toLowerCase()==='height')
  const controls=Object.entries(bodyGroups).flatMap(([group,ids])=>ids.map(id=>{
    const c=data.contours[id],{min,max,metric,origin}=table[id]
    return {id,group,label:id===1?'Chest':c.name,min,max,metric,origin,step:.01,diagnostic:group==='Diagnostics'}
  }))
  function ranges(values=shape.neutral,targets={},settings={}){
    const {scaleByHeight,unlock,multiplier,scale=1}={...defaultRanges,...settings}
    const height=targets[index]??values[index],low=table[index].low[0]*scale,high=table[index].high[1]*scale
    if(!(high>low))throw new RangeError('Invalid height endpoints')
    const t=bounded((height-low)/(high-low),0,1)
    return table.map(c=>{
      const unit=c.metric?scale:1
      let min=unit*(scaleByHeight?lerp(c.low,t):c.min)
      let max=unit*(scaleByHeight?lerp(c.high,t):c.max)
      if(unlock){
        const mid=(max+min)*.5,half=(max-min)*.5*bounded(multiplier,1,5)
        min=mid-half;max=mid+half
      }
      return {min,max}
    })
  }
  return {ranges,controls,rangeTable:table}
}
