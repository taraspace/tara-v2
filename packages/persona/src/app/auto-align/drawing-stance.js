import {shinTrace,shinResiduals} from './drawing-leg.js'
import {supportFeet} from './contact.js'
import {plantedPatches} from './drawing-feet.js'
import {solve} from './solve.js'

const rms=values=>Math.sqrt(values.reduce((s,v)=>s+v*v,0)/values.length)

// Move the knees and ankles in opposite directions for a small standing
// step. Mirroring the changes leaves the pelvis and upper body alone.
// Each segment is specified by its net tilt, so the foot cancels both.
function stance(state,[thigh,shin,lateral,lower]){
  const angles={...state.angles}
  for(const [side,sign] of [['_l',1],['_r',-1]]){
    for(const [bone,x,z] of [['thigh',lateral,thigh],['calf',lower-lateral,shin-thigh],['foot',-lower,-shin]]){
      const key=bone+side,a=angles[key]??[0,0,0]
      angles[key]=[a[0],+(a[1]+x*sign).toFixed(2),+(a[2]+z*sign).toFixed(2)]
    }
  }
  return {...state,angles}
}

export async function refineStance(ctx,state,views,progress){
  const side=views.find(v=>v.side),front=views.filter(v=>!v.side)
  if(!side||!front.length||state.pose!=='relaxed')return state
  const rows=shinTrace(side)
  if(!rows.length)return state
  // Bound the total asymmetry, including previous fits. An existing
  // stride with a larger offset is outside this standing model.
  const half=(name,i)=>((state.angles[name+'_l']?.[i]??0)-(state.angles[name+'_r']?.[i]??0))/2
  const prior=[2,1].flatMap(i=>[half('thigh',i),half('thigh',i)+half('calf',i)])
  const limits=[2.6,1,.8,.8]
  if(prior.some((v,i)=>Math.abs(v)>limits[i]))return state
  const params=limits.map((v,i)=>({lo:Math.max(-v,-v-prior[i]),hi:Math.min(v,v-prior[i])}))
  const {body}=ctx,model=s=>ctx.fitIdentity(false,s)
  const ids=['calf_l','calf_r','foot_l','foot_r'].map(name=>body.jointNames.indexOf(name))
  if(ids.includes(-1))return state
  const start=model(state),support=supportFeet(body,start,views)
  const planted=m=>plantedPatches(body.anchor,m.positions)
  if(!support.planted||!planted(start))return state
  const gap=m=>shinResiduals(side,m,body,rows)
  const error=rms(gap(start))
  if(!(error>2))return state
  // The local thigh axes are oblique. Penalize any lateral drift in
  // both knee and ankle centres, measured in the opposing projections.
  const centers=m=>front.flatMap(v=>{
    const project=v.pointFor(m)
    return ids.map(i=>project(m.joints,i).x)
  })
  const initial=centers(start)
  const drift=m=>centers(m).map((x,i)=>1000*(x-initial[i]))
  const weight=3*Math.sqrt(rows.length/initial.length)
  const before=views.map(v=>v.score(start))
  let best=state,bestError=error
  const controls={
    params,
    probe:.25,quantum:.01,iterations:4,refresh:2,penalty:1,
    change:x=>stance(state,x),
    valid:(_,m)=>support.valid(m)&&planted(m),
    observe(s,m){
      const next=rms(gap(m))
      if(!(next<bestError)||next>error*.84||drift(m).some(d=>Math.abs(d)>1.2))return
      // Revealing an occluded shin expands the side silhouette until
      // the following contour solve restores its measured depth. Keep
      // this trade bounded and preserve the other views immediately.
      if(views.some((v,i)=>v.score(m)<before[i]-(v.side?.025:.002)))return
      best=s
      bestError=next
    }}
  await solve(controls,s=>{
    const m=model(s)
    // A trial can move a leg out of a measurement row. Keep the
    // derivative finite while the acceptance check rejects that trial.
    const residual=gap(m).map(v=>Number.isFinite(v)?v:60)
    return {model:m,residual:residual.concat(drift(m).map(d=>weight*d))}
  },()=>progress('Checking leg overlap and planted feet'))
  return best
}
