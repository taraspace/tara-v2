import {pinned} from '../fit-targets.js'
import {neckSections} from '../../survey/neck.js'
import {maskEdges,meshSpan,refineEdge} from './geometry.js'
import {solve} from './solve.js'
import {improvesOutline} from './silhouette.js'

// Only local pitch is observable from this profile. Roll, yaw and
// existing asymmetries belong to the multi-view pose pass.
const pitchLimits=[['spine_04',3],['spine_05',6],['neck_01',12],['neck_02',10],['head',16]]
const offsets=[['neckLift',22,24],['shoulderLevel',12,23],...neckSections.map(([key,,limit,pin,min])=>[key,limit,pin,min])]
const armJoints=['upperarm_l','upperarm_r','lowerarm_l','lowerarm_r','hand_l','hand_r']

// Fixed longitudinal strips on the body mesh, from the nape down
// between the shoulder blades. A silhouette can jump from the spine
// to either shoulder, hiding a shelf or even a fold in the middle.
const backStrips=[
  [3033,3032,3028,3035,6044,6022,17993,17613,40768,31634,31647],
  [5854,5839,11557,5919,24006,24005,23972,23786,47485,50594,50606],
  [2783,2768,17603,2848,20993,20992,20959,20773,51288,54397,54409]
]
function backResidual(p){
  const residual=[]
  for(const strip of backStrips){
    let prev
    for(let i=1;i<strip.length;i++){
      const a=3*strip[i-1],b=3*strip[i]
      const angle=Math.atan2(p[a+2]-p[b+2],p[a+1]-p[b+1])
      // Penalize steep shelves and abrupt changes in tangent. The
      // zero-cost range allows a gently curved or upright upper back.
      residual.push(15*Math.max(0,angle-.68),14*Math.max(0,-angle-.09))
      if(i>1)residual.push(11*Math.max(0,Math.abs(angle-prev)-.11))
      prev=angle
    }
  }
  // The medial trapezius should flow down towards the acromion
  // instead of leaving a hollow on either side of the neck.
  for(const [inner,mid,outer] of [[11547,5964,5962],[17592,3014,3012]]){
    const y=id=>p[3*id+1]
    residual.push(650*Math.max(0,.018-y(inner)+y(outer)),
      480*Math.max(0,(y(inner)+y(outer))*.5-y(mid)-.001))
  }
  return residual
}

// Work in the body camera after calibration. Moving the crop with the
// head, as in portrait fitting, would erase the error we need to measure.
export async function fitNeck(body,state,modes,side,model,scores,support,baseline,progress){
  const initial=model(state),frame=side.profileFrame(initial)
  if(!frame)return
  const {points,transform,inside,placement,point,xy}=frame
  const joint=name=>point(initial.joints,body.jointNames.indexOf(name))
  const base=joint('neck_01'),head=joint('head')
  const chin=transform(points[152]),nose=transform(points[1])
  const length=chin.y-base.y
  if(!points[1].confidence||!points[152].confidence||length<.01||length>.115||head.y-base.y<.04||
    nose.x>=head.x||Math.hypot(nose.x-head.x,nose.y-head.y)>.22)return
  const lines=[]
  // Probe from the nape down to the rear shoulder. Only the levels
  // between the jaw and collar can constrain the throat as well.
  for(let i=-9;i<=21;i++){
    const y=base.y-i*.008,x=base.x+(head.x-base.x)*(y-base.y)/(head.y-base.y)
    const axis={x,y,nx:1,ny:0}
    const u=(x-placement.x)/placement.height,v=(y-placement.y)/placement.height-.5
    const photo=maskEdges({...axis,x:u,y:v},inside)
    const span=meshSpan(axis,xy,body.triangles)
    if(!photo||!span)continue
    const lo=(refineEdge(frame,u+photo.lo,v,-1)-u)*placement.height
    const hi=(refineEdge(frame,u+photo.hi,v,1)-u)*placement.height
    if(Math.abs(hi-span.right.d)>.048)continue
    const throat=y<chin.y-.008&&i<=2&&hi-lo<.14&&Math.abs(lo-span.left.d)<.04
    const chest=i>2&&i<=9&&hi-lo<.205&&Math.abs(lo-span.left.d)<.032
    lines.push({axis,lo,hi,throat,chest})
  }
  if(lines.filter(l=>l.throat).length<2)return
  const marks=[[17088,1],[2977,152],[2905,13],[4050,frame.retry?159:386]]
    .filter(([,k])=>points[k].confidence).map(([id,k])=>({id,photo:points[k],vertex:true}))
  // Raising both arms can improve the rear shoulder edge at the expense
  // of the front view. Keep their established height more tightly than depth.
  const arms=armJoints.map(name=>{
    const i=3*body.jointNames.indexOf(name)
    return {i,p:initial.joints.slice(i,i+3)}
  })
  const params=[]
  if(modes.includes('pose')){
    for(const [name,limit] of pitchLimits){
      const start=state.angles[name]?.[2]??0
      params.push({lo:Math.max(-limit,-180-start),hi:Math.min(limit,180-start),set(s,d){
        const a=s.angles[name]=[...(s.angles[name]??[0,0,0])]
        a[2]=+(start+d).toFixed(1)
      }})
    }
  }
  // Leave disabled sculpt layers and pinned measurements alone.
  if(modes.includes('body')&&state.custom){
    for(const [name,limit,id,min=-limit] of offsets){
      const start=state.detail.survey?.[name]??0
      if(pinned(state,id)||start<min||start>limit)continue
      params.push({lo:min-start,hi:limit-start,set(s,d){
        s.detail={...s.detail,survey:{...s.detail.survey,[name]:+(start+d).toFixed(1)}}
      }})
    }
  }
  if(!params.length)return
  await progress('Fitting neck and shoulders',true)
  const before=scores(initial)
  const controls={params,probe:1,quantum:.1,penalty:.018,iterations:5,refresh:2,
    change(x){
      const s={...state,angles:{...state.angles}}
      x.forEach((d,i)=>{if(d)params[i].set(s,d)})
      return s
    },valid:(_,m)=>support.valid(m)}
  let best
  controls.observe=(candidate,m,x,end)=>{
    const after=scores(m)
    if(!improvesOutline(before,after,baseline)||after.some((a,i)=>a!=null&&a<baseline[i]-.002))return
    if(!best||best.end>end)best={state:candidate,after,end,changed:x.filter(Boolean).length}
  }
  const result=await solve(controls,s=>{
    const m=model(s),{point,xy}=side.profileFrame(m)
    const residual=backResidual(m.positions)
    const add=d=>residual.push(240*d*Math.sqrt(2/(1+Math.hypot(1,d/.012))))
    for(const {i,p} of arms){
      residual.push((m.joints[i+1]-p[1])*340,(m.joints[i+2]-p[2])*45)
    }
    for(const {id,photo} of marks){
      const p=point(m.positions,id),q=transform(photo)
      add(p.x-q.x);add(1.4*(p.y-q.y))
    }
    for(const [name] of pitchLimits){
      const d=(s.angles[name]?.[2]??0)-(state.angles[name]?.[2]??0)
      residual.push(d*(name.startsWith('spine')?.6:.35))
    }
    // Discourage ripples where the independently controlled sections meet.
    const delta=key=>(s.detail.survey?.[key]??0)-(state.detail.survey?.[key]??0)
    for(const [a,b] of [['throatTop','throatBase'],['throatBase','neckChest'],['neckChest','collarChest'],
      ['napeTop','napeMid'],['napeMid','napeBase'],['napeBase','neckBack']]){
      residual.push((delta(a)-delta(b))*.11)
    }
    // The nose-to-chin direction constrains tilt independently of translation.
    const tip=point(m.positions,17088),jaw=point(m.positions,2977)
    add(2.4*(tip.x-jaw.x-(nose.x-chin.x)))
    // A shirt or raised arm can project beyond the actual back. Check
    // deeper rows as well and resist a local bulge below the shoulders.
    const back=s.detail.survey?.neckBack||0
    residual.push(back*.55,(s.detail.survey?.shoulderBlade||0)*.88,delta('neckLift')*.8)
    // The outer contour can switch from neck to blade even if each
    // strip is smooth in isolation. Limit the bend at that handoff.
    let previous,angle
    for(const {axis,lo,hi,throat,chest} of lines){
      const span=meshSpan(axis,xy,body.triangles)
      add(span?span.right.d-hi:.06)
      const right=span&&axis.x+span.right.d
      if(right!=null&&previous&&previous.y-axis.y<.009){
        const next=Math.atan2(right-previous.x,previous.y-axis.y)
        residual.push(10*Math.max(0,next-.7),angle==null?0:6*(next-angle))
        angle=next
      }else{
        residual.push(0,0)
        angle=undefined
      }
      previous=right==null?null:{x:right,y:axis.y}
      if(throat||chest)add(span?(span.left.d-lo)*(chest?1.35:1):.06)
      if(throat)add(span?span.width-(hi-lo):.06)
    }
    return {model:m,residual}
  },()=>progress('Fitting neck and shoulders'))
  if(!best||best.end>result.start*.96)return
  // Show the same fine landmarks used in this pass instead of the
  // coarse nose and eye estimates used for full-body registration.
  side.marks=[...side.marks.filter(m=>!m.vertex),...marks]
  const {after,end,changed}=best
  return {state:best.state,info:{mode:'neck',changed,start:result.start,end,before,after}}
}
