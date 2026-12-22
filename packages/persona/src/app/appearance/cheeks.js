import {adjusted,sliders,motionGuard,protectedPoints,displaced} from '../../precision/solve/parameters.js'
import {folded,step} from '../../precision/solve/step.js'
import {median,location,clamp} from './transfer.js'

// Measure the visible cheeks on both sides independently. Differences
// across rows detect the oblique transition under the zygoma. Also measure
// bilateral absolute falloff to avoid buying a match by lifting the upper
// reference region. Global exposure and linear light tilt cancel in log RGB.
const cols=8,rows=12
const count=(rows-3)*(cols-2)
export function cheekSignal(atlas){
  const grid=Array.from({length:2},()=>Array.from({length:rows},()=>Array.from({length:cols},()=>[])))
  atlas.forEach((rgb,i)=>{
    if(!rgb)return
    const [x,y]=location(i)
    const u=(Math.abs(x)-30)/4,v=(-y-18)/4,c=Math.round(u),r=Math.round(v)
    if(c<0||c>=cols||r<0||r>=rows)return
    const [red,green,blue]=rgb
    if(red<25||green<14||red>=253||green>=251||blue>red*1.32||red>green*2.7)return
    grid[x>0?1:0][r][c].push(Math.log(.35*red+.50*green+.15*blue))
  })
  const logs=grid.map(side=>side.map(row=>row.map(a=>{
    if(a.length<39)return null
    const m=median(a)
    if(median(a.map(x=>Math.abs(x-m)))>.12)return null
    return a.reduce((sum,x)=>sum+clamp(x,m-.13,m+.13),0)/a.length
  })))
  const relative=[[],[]],absolute=[]
  // Regress the vertical illumination trend on medial skin. A separate
  // denominator on every row would let a single highlight beside the
  // nostril dominate lateral shape. The model remains invariant to tilt.
  const references=logs.map(side=>{
    const samples=side.flatMap((cells,y)=>cells.slice(0,2).filter(Number.isFinite).map(v=>({v,y})))
    if(samples.length<rows)return null
    const mean=fn=>samples.reduce((s,p)=>s+fn(p),0)/samples.length
    const my=mean(p=>p.y),mv=mean(p=>p.v)
    const slope=mean(p=>(p.y-my)*(p.v-mv))/mean(p=>(p.y-my)**2)
    return row=>mv+(row-my)*slope
  })
  if(references.includes(null))return Array(count*3).fill(null)
  for(let y=3;y<rows;y++)for(let x=2;x<cols;x++){
    const slopes=logs.map((side,i)=>{
      const slope=r=>{
        const a=side[r][0],b=side[r][1],c=side[r][x]
        if(a==null||b==null||c==null||Math.abs(a-c)>.7)return null
        return (a+b)/2-c
      }
      const low=slope(y),upper=[0,1,2].map(slope).filter(Number.isFinite)
      const valid=low!=null&&upper.length>=2
      relative[i].push(valid?100*(low-median(upper)):null)
      return low==null?null:references[i](y)-side[y][x]
    })
    absolute.push(slopes.includes(null)?null:50*(slopes[0]+slopes[1]))
  }
  return [...relative[0],...relative[1],...absolute]
}

export async function fitCheeks(ctx,state,atlas,probe,progress=async()=>{}){
  const goal=cheekSignal(atlas)
  const skip=reason=>({state,info:{changed:0,reason}})
  if(Math.abs(state.attachments.faceReferenceFront.camera?.yaw||0)>14||goal.slice(count*2).filter(Number.isFinite).length<count*.55)
    return skip('Both cheeks need to be visible in Front.')
  const limits={buccalExtension:100,malarVolume:32,cheekTransfer:32,cheekSeptum:50,hollow:25,submalarDepth:55}
  const params=sliders(state.head).filter(p=>p.key in limits).map(p=>{
    const bound=limits[p.key]
    const vals=['left','right'].map(s=>state.head.anatomy?.[s]?.[p.key]||0)
    return {...p,lo:Math.max(p.lo,Math.min(0,-bound-Math.min(...vals))),
      hi:Math.min(p.hi,Math.max(0,bound-Math.max(...vals)))}
  }).filter(p=>p.hi-p.lo>=6)
  if(!params.length)return skip('Cheek controls already at limits.')
  await progress('Measuring cheek contrast')
  const rig=ctx.body.head,pins=protectedPoints(rig,state.head)
  const base=ctx.fitIdentity(false,state),anchor=base.head.anchor.slice()
  // Use the real studio lights, final material and saved hair. Probe the
  // same image columns throughout, so hidden patches cannot silently drop.
  const sample=model=>probe.read(state.look,model,cheekSignal)
  const start=sample(base)
  const use=goal.map((g,i)=>g!=null&&start[i]!=null?i:-1).filter(i=>i>=0)
  if(use.filter(i=>i>=2*count).length<count*.55)return skip('Too little visible skin to compare cheeks.')
  const safe=motionGuard(rig,ctx.body,state.head,true)
  const residual=signal=>use.map(i=>signal[i]-goal[i])
  // Concentrate the solve on the oblique interface. Whole-cheek mean
  // contrast can prefer a featureless surface and an overly dark top.
  const weights=use.map(i=>{
    const row=Math.floor(i%count/(cols-2)),col=i%(cols-2)
    const band=1+3*clamp(1-Math.abs(row-7+.65*col)/3.5)*col/5
    return i<2*count ? .42*band:3*band
  })
  const cost=r=>r.reduce((sum,x,i)=>sum+weights[i]*(Math.abs(x)<10?x*x:20*Math.abs(x)-100),0)
  const total=weights.reduce((sum,w)=>sum+w,0)
  const error=r=>r.reduce((sum,x,i)=>sum+weights[i]*Math.abs(x),0)/total
  // The older sculpt and pocket volumes overlap in the same skin
  // patch. Penalize directions which can cancel the main volume solve.
  const prior=params.map(p=>({submalarDepth:12,hollow:48,cheekTransfer:64,malarVolume:64}[p.key]??1))
  const penalty=.04
  const initial=residual(start)
  let best={x:params.map(()=>0),state,r:initial,cost:cost(initial)}
  function evaluate(x,guard){
    const candidate={...state,head:adjusted(state.head,params,x)}
    const m=ctx.fitIdentity(false,candidate),a=m.head.anchor
    let peak=0
    for(let i=0;i<a.length;i+=3)
      peak=Math.max(peak,1000*Math.hypot(a[i]-anchor[i],a[i+1]-anchor[i+1],a[i+2]-anchor[i+2]))
    if(guard&&(peak>6.5||pins.some(id=>displaced(anchor,a,id))||folded(ctx.body.triangles,anchor,a)))return
    const signal=sample(m)
    if(use.some(i=>signal[i]==null))return
    const r=residual(signal)
    return {state:candidate,x,r,peak,cost:cost(r)+penalty*x.reduce((s,v,i)=>s+prior[i]*v*v,0)}
  }
  // Boundary position has zero derivative until a compartment changes
  // volume. Probe both directions first so it can participate on pass one.
  const volume=params.findIndex(p=>p.key==='buccalExtension')
  if(volume>=0){
    for(const fraction of [-.5,.5,-1,1]){
      await progress('Testing buccal volume')
      const p=params[volume]
      const candidate=params.map((_,i)=>i===volume?Math.round((fraction<0?p.lo:p.hi)*Math.abs(fraction)):0)
      const trial=evaluate(candidate,true)
      if(trial&&trial.cost<best.cost&&error(trial.r)<error(best.r)&&safe(trial.state.head))best=trial
    }
  }
  for(let pass=0;pass<6;pass++){
    const {x,r}=best,cols=[]
    for(const [j,p] of params.entries()){
      await progress('Testing '+p.label.toLowerCase()+' · '+(pass+1)+' / 6')
      const d=p.hi-x[j]>=14?14:x[j]-p.lo>=14?-14:p.hi-x[j]>x[j]-p.lo?p.hi-x[j]:p.lo-x[j]
      const trial=evaluate(x.map((v,k)=>j===k?v+d:v),false)
      cols.push(r.map((v,i)=>trial?Math.sqrt(weights[i])*(trial.r[i]-v)/d:0))
    }
    const rhs=r.map((v,i)=>Math.sqrt(weights[i])*clamp(-v,-15,15))
    for(const [i,w] of prior.entries()){
      const scale=Math.sqrt(penalty*(w-1))
      rhs.push(-scale*x[i])
      cols.forEach((col,j)=>col.push(j===i?scale:0))
    }
    const delta=step(cols,rhs,x,params,penalty)
    for(const factor of [1,.5,.25]){
      const proposed=x.map((v,i)=>clamp(Math.round(v+factor*delta[i]),params[i].lo,params[i].hi))
      if(proposed.every((v,i)=>v===x[i]))break
      await progress('Checking cheek shape and motion')
      const trial=evaluate(proposed,true)
      if(trial&&trial.cost<best.cost-.05&&error(trial.r)<error(best.r)&&safe(trial.state.head)){
        best=trial;break
      }
    }
    if(x===best.x)break
  }
  const before=error(initial),after=error(best.r)
  if(after>=before-Math.max(.15,before*.025))return skip('No reliable improvement to cheek contrast.')
  const changes=params.flatMap((p,i)=>best.x[i]?[{key:p.key,delta:best.x[i]}]:[])
  return {state:best.state,info:{changed:changes.length,changes,start:before,end:after,
    units:'weighted mean absolute log contrast × 100',samples:use.length,peakMM:best.peak}}
}
