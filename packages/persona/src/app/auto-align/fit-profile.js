import {profileOffsets} from '../../survey/profile.js'
import {neckSections} from '../../survey/neck.js'
import {breastControls} from '../../epic/breasts.js'
import {gluteControls} from '../../epic/glutes.js'
import {edgeSamples,outlineRows,probeEdges} from './outline.js'
import {solve} from './solve.js'

const bands={
  'Upper thigh':['thighDepth','seatBlend','glutes.lift','glutes.lower','glutes.projection'],
  Seat:['waistDepth','thighDepth','seatBlend','glutes.projection','glutes.lift','glutes.upper','glutes.lower','glutes.roundness','glutes.width'],
  Waist:['waistDepth','lumbarCurve','abdomen','taper','glutes.high','glutes.upper'],
  Chest:['breasts.projection','breasts.lift','breasts.upper','breasts.lower','breasts.width','shoulderBlade','posture'],
  Neck:['neckBlend','napeBase','neckBack','napeMid','throatBase','neckChest','trapezius','shoulderBlade'],
  Shoulder:['shoulderDepth','shoulderRoot','neckBlend','shoulderBlade','deltoid','posture','trapezius'],
  'Upper arm':['armProfile','deltoid','shoulderRoot'],
  Forearm:['forearmProfile']
}
export const survey={...profileOffsets,...Object.fromEntries(neckSections.map(([id,label,max,,min=-max])=>[id,[label,min,max]]))}
const shared={armProfile:'Upper arm profile',forearmProfile:'Forearm profile',deltoid:'Shoulder cap',posture:'Upper back',abdomen:'Abdomen',taper:'Waist taper'}
const torso={breasts:breastControls,glutes:gluteControls}
function control(state,path){
  const [group,key]=path.split('.')
  const detail=state.detail
  if(key){
    const c=torso[group].find(c=>c.id===key)
    const values=['left','right'].map(side=>detail[group]?.[side]?.[key]??0)
    return {path,label:(group==='breasts'?'Breast ':'Glute ')+c.label.toLowerCase(),suffix:c.unit,unit:c.unit==='%'?6:1,
      min:c.min-Math.min(...values),max:c.max-Math.max(...values),step:c.step,
      set(d,v){
        const obj=d[group]??={}
        for(const [i,side] of ['left','right'].entries())(obj[side]??={})[key]=values[i]+v
      }}
  }
  const [label,lo,hi]=survey[path]??[shared[path],-100,100]
  const start=(survey[path]?detail.survey:detail)?.[path]??0
  return {path,label,suffix:survey[path]?'mm':'%',unit:survey[path]?1:7,min:lo-start,max:hi-start,step:survey[path] ? .1 : 1,
    set(d,v){(survey[path]?(d.survey??={}):d)[path]=+(start+v).toFixed(1)}}
}

export function profileControls(state,samples,drag){
  const names=new Set((drag?[drag]:samples).flatMap(s=>bands[s.region]))
  const side=samples.some(s=>s.view.angle==='Side'&&s.gap!=null)
  const params=[]
  for(const path of names){
    if(!state.custom&&!path.includes('.'))continue
    if(!side&&!['deltoid','taper','armProfile','forearmProfile','glutes.width','glutes.high','breasts.width'].includes(path))continue
    if(!drag&&/^(glutes\.(width|high)|breasts\.width|napeBase|neckBack|napeMid|trapezius|throatBase|neckChest)$/.test(path))continue
    const c=control(state,path)
    if(c.min>0||c.max<0||c.min===c.max)continue
    const limit=drag?20:path.startsWith('breasts.')&&c.unit===6?5:16
    params.push({...c,lo:Math.max(-limit,c.min/c.unit),hi:Math.min(limit,c.max/c.unit)})
  }
  const delta=(p,x)=>Math.max(p.min,Math.min(p.max,+(Math.round(x*p.unit/p.step)*p.step).toFixed(1)))
  return {params,probe:2,penalty:drag ? .22 : .024,iterations:drag?3:4,quantum:.1,
    change(x){
      const detail=structuredClone(state.detail)
      x.forEach((v,i)=>{const d=delta(params[i],v);if(d)params[i].set(detail,d)})
      return {...state,detail}
    },
    edits:x=>params.flatMap((p,i)=>{
      const d=delta(p,x[i])
      return d?[{path:p.path,label:p.label,delta:d,limit:d===p.min||d===p.max}]:[]
    })}
}

const mean=a=>a.reduce((n,d)=>n+Math.abs(d),0)/a.length
export async function fitProfile(ctx,state,views,baseline,support,progress,drag){
  const model=s=>ctx.fitIdentity(false,s)
  const start=model(state),before=views.map(v=>v.score(start))
  const rows=drag?.rows??outlineRows(ctx.body,start,views)
  const samples=edgeSamples(rows).filter(e=>e.gap!=null)
  if(!samples.length)return
  const controls=profileControls(state,samples,drag)
  if(!controls.params.length)return
  const side=views.find(v=>v.angle==='Side')
  const chestTop=side?.pointFor?.(start)(start.joints,ctx.body.jointNames.indexOf('spine_05')).y
  const initial=probeEdges(samples,start)
  const desired=samples.map((e,i)=>{
    if(!drag)return e.goal
    const dist=Math.hypot(drag.position.x-e.position.x,drag.position.y-e.position.y)
    const nearby=drag.view===e.view&&drag.sign===e.sign
    return initial[i]+(nearby?drag.distance*Math.exp(-((dist/.047)**2)):0)
  })
  const errors=m=>probeEdges(samples,m).map((x,i)=>(x-desired[i])*1000)
  const loss=values=>values.map((v,i)=>{
    const {region,view,sign}=samples[i]
    const side=view.angle==='Side'
    // A foreshortened sleeve above the chest can obscure the top of
    // the bust in a side view. Give the lower, visible arc priority.
    const chest=side&&region==='Chest'&&sign<0
    const weight=drag?(Math.abs(desired[i]-initial[i])>.00001?2:.23):
      chest&&samples[i].position.y>chestTop ? .08 : chest?1.4:
      region==='Upper arm'?1.2:region==='Forearm' ? .45 : !side ? .5 :
      region==='Shoulder'&&sign<0 ? .1 : region==='Neck' ? .6 : 1
    return weight*v*.24*Math.sqrt(2/(1+Math.hypot(1,v/10)))
  })
  const gap=mean(errors(start))
  if(!drag&&gap<1.5)return
  controls.valid=(_,m)=>support.valid(m)
  let best
  controls.observe=(candidate,m,x,end)=>{
    const after=views.map(v=>v.score(m))
    if(after.some((a,i)=>a!=null&&a<baseline[i]-.002))return
    if(!drag&&after.reduce((n,a,i)=>n+(a==null?0:a-before[i]),0)<0)return
    const edits=controls.edits(x)
    const gapAfter=mean(errors(m))
    if(!edits.length||best&&best.info.end<=end||!drag&&gapAfter>gap*.98)return
    best={state:candidate,info:{mode:'profile',changed:edits.length,edits,before,after,end,gapBefore:gap,gapAfter,count:samples.length}}
  }
  const result=await solve(controls,t=>{
    const m=model(t)
    const residual=loss(errors(m))
    if(!drag)for(const id of ['upper','lower','lift']){
      const v=t.detail.breasts?.left?.[id]??0
      residual.push(v*(id==='lift' ? .23 : .062))
    }
    if(!drag)for(const id of ['upper','lower','roundness']){
      const v=t.detail.glutes?.left?.[id]??0
      residual.push(Math.max(0,Math.abs(v)-70)*.12)
    }
    return {model:m,residual}
  },()=>progress('Refining body contours'))
  if(best)best.info.start=result.start
  return best
}
