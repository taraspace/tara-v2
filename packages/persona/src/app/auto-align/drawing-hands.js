import {profileArmPose,polishHands} from './drawing-hand-detail.js'
import {crossedFingers} from './drawing-intersections.js'
import {handProfile} from './drawing-hand-profile.js'
import {extent} from '../../math/mesh.js'
import {digitSurface} from '../../extremities/measure.js'
import {solve} from './solve.js'
import {folded} from '../../precision/solve/step.js'

// On a turnaround the hand is the detached run outside the hip. A thumb
// can appear as a shorter, separate run inside the four fingers. The
// profile can supply depth once a frontal or rear view shows this gap.
export function handTrace(view,sign,height,x,y){
  const rows=[]
  // Each scanline votes once, at the centre of its source pixel.
  const step=view.pixel?view.placement.height/view.pixel:height/1000
  const floor=view.pixel?view.placement.y-view.origin.y+step*.5:y
  const center=floor+Math.round((y-floor)/step)*step
  for(let i=Math.ceil(-.13*height/step);i<=.032*height/step;i++){
    const level=center+i*step
    const runs=view.cuts(level/(view.stature??height)).map(([a,b])=>sign>0?[a,b]:[-b,-a])
      .filter(([a,b])=>a>x-height*.057&&b<x+height*.093).sort(([a],[b])=>a-b)
    if(!runs.length)continue
    const [lo,edge]=runs[0],hi=runs.at(-1)[1]
    const split=runs.length>1&&runs[1][0]-edge>.002&&edge-lo<(hi-lo)*.47&&level<y-.02*height&&level>y-.078*height
    rows.push({y:level,lo,hi,continuous:runs.length===1,...(split&&{thumb:edge,finger:runs[1][0]})})
  }
  if(rows.length*step<.08*height||rows[0].y<y-height*.12||rows[0].y>y-height*.066)return
  // Do not bridge missing runs across a cropped or obscured palm.
  if(rows.some((r,i)=>Math.abs(r.y-rows[0].y-step*i)>step*.1))return
  const gap=rows.filter(r=>r.finger!=null)
  if(gap.length<3||gap.length*step<.006*height)return
  return {rows,tip:rows[0].y,thumb:gap[0].y,step}
}

function handSections(body,side,profile=false){
  const digit=new Int8Array(body.anchor.length/3).fill(-1)
  for(const [i,id] of ['thumb','index','middle','ring','pinky'].entries())
    for(const k of digitSurface(body,'Hands',side,id).vertices)digit[k]=i
  const edges=[],sign=side==='left'?1:-1
  const {anchor,triangles}=body,limit=profile ? .22 : .32
  for(let i=0;i<triangles.length;i++){
    const a=triangles[i],b=triangles[i%3===2?i-2:i+1]
    if(sign*anchor[a*3]<limit||anchor[a*3+1]<.8)continue
    edges.push(3*a,3*b,digit[a]===digit[b]?digit[a]:-1)
  }
  // Only vertices incident to an arm edge need projecting through the
  // optional perspective camera. Reuse the buffer across solver probes.
  const vertices=new Set()
  for(let i=0;i<edges.length;i+=3){
    vertices.add(edges[i]);vertices.add(edges[i+1])
  }
  const projected=new Float32Array(body.anchor.length)
  return (p,{rows,step,tip},view)=>{
    const axis=profile&&!view.camera?2:0
    const facing=view.angle==='Back'?-sign:sign
    const direction=view.camera?(profile?1:facing):(profile?-1:sign)
    if(view.camera){
      const project=view.pointFor(),point={}
      for(const i of vertices){
        const q=project(p,i/3,point)
        projected[i]=q.x-view.origin.x
        projected[i+1]=q.y-view.origin.y
      }
      p=projected
    }
    const cuts=rows.map(r=>({lo:Infinity,hi:-Infinity,thumb:-Infinity,finger:Infinity,
      digits:r.centers||r.continuous&&r.y<=tip+.045?Array.from({length:4},()=>[Infinity,-Infinity]):null}))
    let end=Infinity,thumbEnd=Infinity
    const ends=Array(4).fill(Infinity)
    for(let k=0;k<edges.length;k+=3){
      const a=edges[k],b=edges[k+1],id=edges[k+2],u=p[a+1],v=p[b+1]
      if(v<=u)continue
      end=Math.min(end,u)
      if(id===0)thumbEnd=Math.min(thumbEnd,u)
      if(id>0)ends[id-1]=Math.min(ends[id-1],u)
      if(u>rows.at(-1).y)continue
      let start=Math.max(0,Math.min(rows.length-1,Math.floor((u-tip)/step)))
      while(start>0&&rows[start-1].y>=u)start--
      for(let j=start;j<rows.length&&rows[j].y<v;j++){
        if(rows[j].y<u)continue
        const x=direction*(p[a+axis]+(p[b+axis]-p[a+axis])*(rows[j].y-u)/(v-u))
        const r=cuts[j]
        r.lo=Math.min(r.lo,x);r.hi=Math.max(r.hi,x)
        if(id===0)r.thumb=Math.max(r.thumb,x)
        else r.finger=Math.min(r.finger,x)
        if(r.digits&&id>0){
          const d=r.digits[id-1]
          d[0]=Math.min(d[0],x);d[1]=Math.max(d[1],x)
        }
      }
    }
    return {cuts,end,thumbEnd,ends}
  }
}

function controls(state,profile){
  // These are changes from the standing solve. A partly turned wrist
  // exposes the thumb gap to the first numerical derivative. Keep any
  // existing global or per-side digit edits untouched.
  const roll=state.angles.hand_l?.[0]??0
  const field=(id,max,unit)=>{
    const base=state.detail?.localContours?.[id]??0
    return [id,'contour',-max-base,max-base,unit]
  }
  const params=[
    ...(state.detail?[field('forearmLength',20,2)]:[]),
    ...(profile?.arm&&state.detail?[
      ['upperarm',2,-5,5,.35],
      ...Array.from({length:10},(_,i)=>field('Armdepth'+(i+1),10,1.2))
    ]:[]),
    ['hand',0,-8-roll,40-roll,2,Math.abs(roll)<8?22-roll:0],['lowerarm',1,-1.5,1.5,.25],
    ['hand',1,-18,14,1],['hand',2,-10,10,.6],
    ['thumbSpread',null,-14,22,1.5],['thumbBase',null,-12,20,1.5],
    ['indexMcp',null,-7,10,1],['middleMcp',null,-8,10,1],
    ['ringMcp',null,-8,10,1],['pinkyMcp',null,-12,6,1],
    ['thumbMcp',null,-8,10,1],['thumbIp',null,-8,10,1],
    ['pinkyPip',null,-6,7,.8],['indexPip',null,-6,7,.8],
    ['middlePip',null,-6,7,.8],['ringPip',null,-6,7,.8],
    ['wristDepth',null,-9,10,2],['wristWidth',null,-15,10,2],
    ['palmDepth',null,-9,10,2],['palmWidth',null,-14,10,2],
    ['palmLength',null,-8,8,1.5],['thumbPlacement',null,-5,5,.6],
    ['thumbReach',null,-5,5,.6],['thumbLength',null,-8,8,1.5],
    ['thumbWidth',null,-9,9,2],['thumbDepth',null,-9,9,2],
    ['pinkyLength',null,-8,8,1.5],['ringLength',null,-8,8,1.5],
    ['indexLength',null,-8,8,1.5],['middleLength',null,-8,8,1.5],
    ...(profile?[
      ['lowerarm',2,-9,9,.5],['fingerSpread',null,-25,12,3],
      ['fingerSpacing',null,-.6,1,.15],
      ['indexSpread',null,-4,4,.7],['middleSpread',null,-4,4,.7],
      ['ringSpread',null,-4,4,.7],['pinkySpread',null,-4,4,.7]
    ]:[])
  ].filter(([name,axis])=>axis!=null||[state.digits,state.digits.left,state.digits.right].every(d=>d?.[name]==null))
    .map(([name,axis,lo,hi,unit,start=0])=>({name,axis,unit,lo:lo/unit,hi:hi/unit,start:start/unit}))
  return {params,initial:params.map(p=>p.start),probe:1,penalty:.5,iterations:9,refresh:3,quantum:.1,change(x){
    const angles=structuredClone(state.angles),digits={...state.digits},next={...state,angles,digits}
    params.forEach(({name,axis,unit},i)=>{
      const d=x[i]*unit
      if(axis==='contour'){
        if(!d)return
        if(next.detail===state.detail)next.detail={...state.detail,localContours:{...state.detail.localContours}}
        next.detail.localContours[name]=+((state.detail.localContours?.[name]??0)+d).toFixed(2)
      }else if(axis==null){if(d)digits[name]=+d.toFixed(2)}
      else for(const tag of ['_l','_r']){
        const a=angles[name+tag]??=[0,0,0]
        a[axis]=+(a[axis]+d).toFixed(2)
      }
    })
    return next
  }}
}

export async function refineHands(ctx,state,views,progress){
  const {body}=ctx,model=s=>ctx.fitIdentity(false,s),base=model(state)
  const height=extent(base.positions)[1],traces=[],rest=base.restPositions?.slice()
  for(const sign of [-1,1]){
    const hand=body.jointNames.indexOf(sign>0?'hand_l':'hand_r')*3
    if(hand<0)continue
    let measure
    for(const v of views)if(!v.side){
      const facing=v.angle==='Back'?-sign:sign
      const p=v.camera&&v.pointFor()(base.joints,hand/3)
      const x=p?facing*(p.x-v.origin.x):sign*base.joints[hand]
      const y=p?p.y-v.origin.y:base.joints[hand+1]
      const trace=handTrace(v,facing,height,x,y)
      if(trace){
        measure??=handSections(body,sign>0?'left':'right')
        traces.push({measure,trace,view:v,sign,tip:trace.tip-y+base.joints[hand+1]})
      }
    }
  }
  if(!traces.length)return state
  const wrist=body.jointNames.indexOf('hand_l')*3
  const tip=traces.reduce((a,b)=>a+b.tip,0)/traces.length
  const side=views.find(v=>v.side)
  let profile
  if(wrist>=0&&side?.ink){
    const p=side.camera&&side.pointFor()(base.joints,wrist/3)
    const x=p?p.x-side.origin.x:-base.joints[wrist+2]
    const y=p?p.y-side.origin.y:base.joints[wrist+1]
    profile=handProfile(side,x,y,tip+y-base.joints[wrist+1])
    if(profile)traces.push({measure:handSections(body,'left',true),trace:profile,view:side})
  }
  const score=m=>views.map(v=>v.score(m)),before=score(base)
  function evaluate(s){
    const m=model(s),residual=[]
    for(const {measure,trace,view} of traces){
      const {cuts,end,thumbEnd,ends}=measure(m.positions,trace,view)
      if(!trace.profile)residual.push((end-trace.tip+trace.step/2)*3600,(thumbEnd-trace.thumb+trace.step/2)*3600)
      trace.ends?.forEach((target,i)=>residual.push(Number.isFinite(ends[i])?(ends[i]-target)*3200:0))
      trace.rows.forEach((r,i)=>{
        const section=cuts[i]
        if(!trace.profile&&section.digits){
          // Match a single continuous cluster where no paper shows
          // between fingertips. Outer envelopes alone cannot see gaps.
          let hi=-Infinity,gap=0
          for(const [a,b] of section.digits.sort((a,b)=>a[0]-b[0])){
            if(!Number.isFinite(a))break
            if(Number.isFinite(hi))gap=Math.max(gap,a-hi)
            hi=Math.max(hi,b)
          }
          residual.push(gap*1450)
        }
        r.centers?.forEach((target,k)=>{
          const [lo,hi]=section.digits[k]
          const d=(lo+hi)*.5-target
          residual.push(Number.isFinite(d)?d*950:0)
        })
        for(const key of ['lo','hi','thumb','finger']){
          if(r[key]==null)continue
          // Use the edge of the finger cluster below the thumb even if
          // the mesh thumb extends lower than the drawing.
          const value=key==='lo'&&r.y<trace.thumb&&Number.isFinite(section.finger)?section.finger:section[key]
          const d=value-r[key]
          residual.push(Number.isFinite(d)?d*(trace.profile?1050:1000)/Math.sqrt(Math.hypot(1,d/.007)):0)
        }
      })
    }
    // Adjacent depth controls share one smooth slope along the arm.
    if(profile?.arm){
      const depth=k=>s.detail?.localContours?.['Armdepth'+k]??0
      for(let i=1;i<10;i++)residual.push((depth(i-1)-2*depth(i)+depth(i+1))*1.65)
    }
    return {model:m,residual}
  }
  const fit=controls(state,profile)
  const candidates=[]
  const baseline=evaluate(state).residual.reduce((total,v)=>total+v*v,0)
  fit.observe=(s,m,_,cost)=>{
    if(cost>=baseline)return
    const after=score(m)
    if(after.some((v,i)=>v<before[i]-.00035)||after.reduce((t,v,i)=>t+v-before[i],0)<=0)return
    if(rest&&folded(body.triangles,rest,m.restPositions,body.vertexCount))return
    candidates.push({s,cost})
  }
  await solve(fit,evaluate,()=>progress('Fitting wrists, thumbs and fingertips'))
  // Check the best pose first. An earlier iteration can still improve
  // the fit if the final one closes the space between two fingers.
  for(const {s} of candidates.sort((a,b)=>a.cost-b.cost)){
    const m=model(s)
    if(crossedFingers(body,m.positions))continue
    if(m.restPositions&&crossedFingers(body,m.restPositions))continue
    return polishHands(ctx,state,s,traces,progress)
  }
  return state
}

// Null means the gesture could not be measured. Only a measured result
// may replace a saved gesture or select the shared pose (undefined).
export async function fitSideArms(ctx,state,view,progress=()=>{}){
  if(!view?.side||!view.ink||!view.pointFor||state.pose!=='relaxed'||state.poseOffsets)return null
  const wrist=ctx.body.jointNames.indexOf('hand_l')
  if(wrist<0)return null
  const base=ctx.fitIdentity(false,state)
  const p=view.pointFor()(base.joints,wrist),y=p.y-view.origin.y
  const trace=handProfile(view,p.x-view.origin.x,y,y-.091*view.stature)
  if(!trace?.arm)return null
  return profileArmPose(ctx,state,view,base,trace,progress)
}
