import {browSamples,browErrors} from './brows.js'
import {landmarks,proportions,rf} from './geometry.js'
import {sliders,adjusted,protectedPoints,displaced,motionGuard} from '../solve/parameters.js'
import {step,folded} from '../solve/step.js'

// Coordinates are measurements of the RF construction, in its own units,
// relative to the eye centre. Only constrain axes the drawing describes.
// Points on the outside outline are proxies, not the full 3D silhouette.
export const groups={
  eyeSpace:['Eye spacing','eyeSpace'],
  noseWidth:['Nose width','alarSpan wingFlare'],
  mouthWidth:['Mouth width','lipSpan cornerSpan'],
  jawWidth:['Jaw width','jawWidth angleSpan jawFlare boneSpan'],
  noseLength:['Nose base','nasalDrop septum tipBase tipLift'],
  mouthHeight:['Lip line','lipLevel cornerRise sealArc'],
  eyes:['Eyes & lids','eyeHeight eyeTilt innerCanthus outerCanthus canthalSpan lidUpper lidLower'],
  brows:['Brow shape','browInnerY browPeakY browOuterY browSpan hairStart hairApex hairEnd hairHead hairBend hairPeak hairTail'],
  thickness:['Brow thickness','hairInnerWidth hairMidWidth hairOuterWidth'],
  lips:['Lip shape','upperEdge upperArc lowerEdge lowerPadLip bow'],
  chin:['Chin & jaw','chinRise chinSquare chinPoint chinWidth jawSlope taper mandibleBow boneChinHeight jawHeight ramusHeight'],
  cheeks:['Cheeks','upperWidth cheekPeak lateralPad middlePad lowerPad jowlPad']
}
export const extra=Object.keys(groups).slice(6)
const rows=[
  ['noseWidth',11424,42,null,1.25],['mouthWidth',6135,67,null,1.15],['jawWidth',5339,152,null,1.05],
  ['noseLength',17148,null,142,1.6],['mouthHeight',12691,null,196,1.55],['mouthHeight',6135,null,196,.85],
  ['eyes',3896,131,5,.77],['eyes',4009,53,10,.77],['eyes',4050,null,-17,.8],['eyes',7636,null,14,.85],
  ['lips',12104,null,185,.7],['lips',6155,null,180,.65],['lips',6099,null,187,.6],
  ['lips',12071,null,224,.75],['lips',3121,null,216,.6],
  ['chin',2977,null,307,1.3],['chin',10895,43,307,.7],['chin',23430,76,277,.58],
  ['chin',23185,107,255,.62],['chin',5339,null,197,.55],
  ['cheeks',9921,193.5,null,.9],['cheeks',10376,179,null,.65],['cheeks',5369,149,null,.5]
]
const xy=(p,i)=>[1000*p[3*i],1000*p[3*i+1]]
export function rfFrame(p,mirror,{scale=100,lift=0,offset=0}={}){
  const {origin,chin,cheeks}=landmarks(i=>xy(p,i),mirror)
  const unit=((cheeks[1][0]-cheeks[0][0])/387+(origin[1]-chin[1])/307)*.5
  // Keep one similarity transform for every iteration and blend fraction.
  return {x:origin[0]+offset,y:origin[1]+.35*(chin[1]+307*unit-origin[1])+lift,unit:unit*scale/100}
}
export function rfMarks(enabled,mirror){
  const out=[]
  for(const [key,id,x,y,w] of rows){
    if(!enabled.has(key))continue
    const opposite=mirror(id)
    for(const sign of id===opposite?[1]:[-1,1]){
      out.push({id:sign===1?id:opposite,key,x:x==null||key==='eyes'&&!enabled.has('eyeSpace')?null:sign*x,y,w})
    }
  }
  return out
}
export function errors(p,mirror,frame,enabled,marks=rfMarks(enabled,mirror)){
  const out=[]
  const add=(group,distance,weight)=>out.push({group,distance,weight})
  for(const {id,x,y,w,key} of marks){
    if(x!==null)add(key,p[id*3]*1000-frame.x-frame.unit*x,w)
    if(y!==null)add(key,p[id*3+1]*1000-frame.y+frame.unit*y,w)
  }
  if(enabled.has('eyeSpace')){
    const {eyes}=landmarks(i=>xy(p,i),mirror)
    eyes.forEach(([x],i)=>add('eyeSpace',x-frame.x-(i?1:-1)*92.5*frame.unit,1.6))
  }
  // Preserve the six relative measurements alongside the absolute targets.
  const ratios=proportions(p,mirror)
  for(const key in rf)if(enabled.has(key))add(key,(ratios[key]-rf[key])*frame.unit*(key==='noseLength'||key==='mouthHeight'?307:193.5),1)
  return out
}
function stats(rows){
  const worst=rows.reduce((a,b)=>Math.abs(a.distance)>Math.abs(b.distance)?a:b)
  return {rms:Math.sqrt(rows.reduce((s,r)=>s+r.distance**2,0)/rows.length),worst:groups[worst.group][0],gap:Math.abs(worst.distance)}
}
const evalFace=(rig,data,h)=>rig.apply({positions:data.anchor},{...h,expression:{},rawExpression:{}}).head
export function fitRF(options){
  const job=fitSteps(options)
  let next
  do next=job.next()
  while(!next.done)
  return next.value
}
// Fit brows last. Asking for a brow correction must never let the optimizer
// trade chin, eye or nose motion for a smaller brow error.
export function* fitSteps({rig,data,head,enabled,frame,look={}}){
  const mirror=rig.mirrorVertex,start=evalFace(rig,data,head),pins=protectedPoints(rig,head)
  frame??=rfFrame(start.anchor,mirror)
  const brow=k=>k==='brows'||k==='thickness'
  const core=new Set([...enabled].filter(k=>!brow(k)))
  const hair=new Set([...enabled].filter(brow))
  const safe=motionGuard(rig,data,head)
  const check=({q,h})=>!pins.some(id=>displaced(start.anchor,q.anchor,id))&&!folded(data.triangles,start.anchor,q.anchor)&&safe(h)
  const runs=[]
  let base=head
  for(const scope of [core,hair]){
    if(!scope.size)continue
    const pass=yield* solveRegion({rig,data,head:base,enabled:scope,frame,look,check,hasBrow:scope===hair,offset:runs[0]?.history.length-1||0})
    if(pass){runs.push(pass);base=pass.head}
  }
  if(!runs.length)return null
  const changes=runs.flatMap(p=>p.changes)
  const history=runs[0].history.slice()
  if(runs.length===2){
    const second=runs[1].history
    for(let i=0;i<history.length;i++)history[i]+=second[0]
    for(const v of second.slice(1))history.push(runs[0].history.at(-1)+v)
  }
  function at(strength){
    const f=Math.min(1,Math.max(0,strength/100))
    const h=f===1?base:runs.reduce((h,p)=>adjusted(h,p.params,p.x.map(v=>v*f)),head)
    const q=f===0?start:evalFace(rig,data,h)
    if(f>0&&f<1&&!check({q,h}))return null
    const brows=hair.size?browSamples(data,look,h,q.anchor,frame):[]
    const edges=browErrors(brows,hair)
    const measured=errors(q.anchor,mirror,frame,core)
    return {head:h,brows,ratios:proportions(q.anchor,mirror),...stats(measured.concat(edges)),browRms:edges.length?stats(edges).rms:null}
  }
  const initial=at(0)
  return {initial:initial.rms,browInitial:initial.browRms,history,changes,frame,blocked:runs.some(p=>p.blocked),at}
}
function* solveRegion({rig,data,head,enabled,frame,look,check,hasBrow,offset}){
  const mirror=rig.mirrorVertex,start=evalFace(rig,data,head),pins=protectedPoints(rig,head)
  const marks=rfMarks(enabled,mirror)
  const wanted=new Set([...enabled].flatMap(k=>groups[k]?.[1].split(' ')??[]))
  const params=sliders(head,false,hasBrow).filter(c=>wanted.has(c.key))
  if(!params.length)return null
  // Modest excursions from the character's authored brow. Thickness is
  // measured in guide widths and must never pull the underlying skin.
  const limits={browInnerY:32,browOuterY:32,browPeakY:34,browSpan:18,
    hairStart:20,hairEnd:25,hairHead:18,hairPeak:18,hairBend:14,hairTail:20,hairApex:22,
    hairInnerWidth:25,hairMidWidth:25,hairOuterWidth:25}
  const contour=new Set(['chinSquare','chinPoint','jawSlope','mandibleBow','jowlPad','lowerPad','jawFlare','septum','tipBase','tipLift','wingFlare'])
  for(const c of params){
    const d=limits[c.key]
    if(d){c.lo=Math.max(c.lo,-d);c.hi=Math.min(c.hi,d)}
  }
  const penalty=hasBrow ? .013 : .0032
  function sample(x,skin){
    const h=adjusted(head,params,x)
    const q=skin??evalFace(rig,data,h),e=errors(q.anchor,mirror,frame,enabled,marks)
    const brows=hasBrow?browSamples(data,look,h,q.anchor,frame):[]
    const edges=browErrors(brows,enabled)
    e.push(...edges)
    const residual=e.map(r=>4*r.distance*r.weight)
    // Discourage local kinks around the chin and jaw even when landmarks
    // alone would favour pushing several opposing controls to their stops.
    params.forEach((c,i)=>{if(contour.has(c.key))residual.push(.17*x[i])})
    // Pins constrain the search direction as well as the final result.
    for(const id of pins)for(let j=0;j<3;j++)residual.push((q.anchor[id*3+j]-start.anchor[id*3+j])*200000)
    const cost=residual.reduce((s,v)=>s+v*v,0)+penalty*x.reduce((s,v)=>s+v*v,0)
    return {h,q,residual,cost,rms:stats(e).rms}
  }
  let x=new Float64Array(params.length),state=sample(x),cols,blocked=false
  const history=[state.cost]
  const clamp=(v,i)=>Math.min(params[i].hi,Math.max(params[i].lo,v))
  function probe(i){
    const y=x.slice(),d=params[i].hi-x[i]>=2?2:params[i].lo-x[i]<=-2?-2:params[i].hi-x[i]||params[i].lo-x[i]
    y[i]+=d
    const q=sample(y,params[i].key.startsWith('hair')?state.q:null)
    return q.residual.map((v,k)=>(v-state.residual[k])/d)
  }
  const sections=params.map(c=>[...enabled].find(k=>groups[k]?.[1].split(' ').includes(c.key)))
  for(let k=0;k<(hasBrow?5:14);k++){
    yield offset+k
    if(!cols||k===5||k===10){
      cols=[]
      for(let i=0;i<params.length;i++){
        cols.push(probe(i))
        if(i%6===5)yield offset+k
      }
    }
    const dx=step(cols,state.residual.map(v=>-v),x,params,penalty)
    let next,trial
    for(const f of [1,.5,.25,.125,.0625]){
      trial=x.map((v,i)=>clamp(Math.round(2*(v+f*dx[i]))/2,i))
      if(trial.every((v,i)=>v===x[i]))break
      const q=sample(trial)
      if(q.cost>=state.cost-.0001)continue
      if(!check(q)){blocked=true;continue}
      next=q;break
    }
    if(!next){
      // A single eyelid at its local limit must not stall the entire jaw.
      if(blocked){
        trial=x.slice()
        for(const region of new Set(sections)){
          const part=trial.map((v,i)=>sections[i]===region?clamp(Math.round(2*(v+dx[i]))/2,i):v)
          if(part.every((v,i)=>v===trial[i]))continue
          yield offset+k
          const q=sample(part)
          if(q.cost<(next??state).cost-.001&&check(q)){next=q;trial=part}
        }
      }
      if(!next)break
    }
    const gain=(state.cost-next.cost)/state.cost
    x=trial;state=next;history.push(state.cost)
    if(gain<.0001||state.rms<.04)break
  }
  const changes=params.flatMap((c,i)=>x[i]?[{label:(c.side?c.side+' · ':'')+c.label,key:c.key,side:c.side,delta:x[i],limit:x[i]===c.hi||x[i]===c.lo}]:[])
  return {params,x,history,changes,blocked,head:state.h}
}
