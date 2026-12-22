import {drawingQuality,preservesQuality} from './drawing-quality.js'
import {backDefinition,shapeBack} from './drawing-back.js'
import {refineStance} from './drawing-stance.js'
import {axialDrawing,registerDrawings} from './drawing.js'
import {refineDrawingCameras} from './drawing-camera.js'
import {refineContour} from './drawing-contour.js'
import {contourControls} from '../../epic/contour.js'
import {fitSideArms,refineHands} from './drawing-hands.js'
import {refineFeet} from './drawing-feet.js'
import {folded} from '../../precision/solve/step.js'
import {extent} from '../../math/mesh.js'
import {proportions,primaryProportions,editProportions} from '../../epic/proportions.js'
import {supportFeet} from './contact.js'
import {solve} from './solve.js'
import {improvesOutline} from './silhouette.js'

const stations=100
// Intersect all horizontal planes in one traversal. The material-space
// separation keeps a passing hand out of the hip and waist measurements.
export function sections(body,m,height){
  const rows=Array.from({length:stations},()=>({
    inner:Infinity,outer:0,armIn:Infinity,armOut:0,front:-Infinity,back:-Infinity,span:0
  }))
  const {triangles:t,anchor}=body,p=m.positions
  const dy=height/stations
  for(let i=0;i<t.length;i++){
    const a=t[i]*3,b=t[i%3===2?i-2:i+1]*3
    const lo=p[a+1],hi=p[b+1]
    if(hi<=lo)continue
    for(let j=Math.max(1,Math.ceil(lo/dy));j<stations&&j*dy<hi;j++){
      const u=(j*dy-lo)/(hi-lo),r=rows[j]
      const x=Math.abs(p[a]+u*(p[b]-p[a])),z=p[a+2]+u*(p[b+2]-p[a+2])
      const arm=Math.abs(anchor[a]+u*(anchor[b]-anchor[a]))>.196&&anchor[a+1]>.8
      if(arm){
        r.armIn=Math.min(x,r.armIn);r.armOut=Math.max(x,r.armOut)
      }else{
        r.inner=Math.min(x,r.inner);r.outer=Math.max(x,r.outer)
        r.front=Math.max(r.front,z);r.back=Math.max(r.back,-z)
      }
      r.span=Math.max(r.span,x)
    }
  }
  return rows
}

function observations(views){
  const out=[]
  for(const v of views)for(let i=2;i<99;i++){
    const cuts=v.cuts(i/stations)
    if(!cuts.length)continue
    const add=(field,value,weight=1)=>out.push({i,field,value,weight})
    if(v.side){
      // Side photos conflate the two legs. Use the envelope at low
      // weight below the pelvis, and never infer an arm length from it.
      const w=i<7?.15:i<49?.75:i>=84?.55:1
      add('front',-cuts[0][0],w)
      add('back',cuts.at(-1)[1],w)
      continue
    }
    for(const sign of [-1,1]){
      const half=cuts.map(([a,b])=>sign>0?[a,b]:[-b,-a]).filter(([,b])=>b>0)
        .sort(([a],[b])=>a-b)
      if(!half.length)continue
      const [a,b]=half[0]
      if(i<48)add('inner',Math.max(0,a),.65)
      if(i>=70&&i<=75&&half.length===1){
        add('armIn',.6*b,.32)
        add('clearance',-.003,.9)
      }
      if(i>70||i<44)add('span',half.at(-1)[1],i>82?.52:.72)
      else if(half.length>=2){
        add('outer',b,.72)
        add('armOut',half.at(-1)[1],i<53?.4:.64)
        add('armIn',half[1][0],i<53?.28:.56)
      }else if(i<51)add('outer',b,.7)
    }
  }
  return out
}

function parameters(state,views,pose){
  const depth=views.some(v=>v.side)
  const params=primaryProportions.filter(p=>depth||!/(Depth|Z)$/.test(p.id)).map(p=>({
    id:p.id,lo:p.min,hi:p.max,start:state.detail.proportions?.[p.id]??0
  }))
  if(pose){
    // Choose a standing seed, then solve mirrored rotations. The summed
    // leg angles keep both soles parallel to the ground.
    params.push({joint:'upperarm',axis:1,lo:-32,hi:0,start:-13},
      {joint:'lowerarm',axis:1,lo:-14,hi:14,start:0},
      {joint:'hand',axis:2,lo:-18,hi:24,start:8},
      {joint:'thigh',axis:1,lo:-3,hi:8,start:3},
      {joint:'calf',axis:1,lo:-10,hi:6,start:-3})
  }
  if(state.pose==='relaxed')for(const p of params){
    if(!p.joint)continue
    const angle=state.angles[p.joint+'_l']?.[p.axis]
    if(angle>=p.lo&&angle<=p.hi)p.start=angle
  }
  return {params,initial:params.map(p=>p.start),probe:1,iterations:6,refresh:2,penalty:.075,quantum:.1,
    change(x){
      const detail={...state.detail,proportions:{...state.detail.proportions}}
      const values=editProportions(detail),angles={...state.angles}
      params.forEach(({id,joint,axis},i)=>{
        const value=+x[i].toFixed(2)
        if(id){
          if(value)values[id]=value
          else delete values[id]
          return
        }
        for(const side of ['_l','_r']){
          const a=angles[joint+side]=[...(state.angles[joint+side]??[0,0,0])]
          a[axis]=value
        }
      })
      if(pose)for(const side of ['_l','_r']){
        const foot=angles['foot'+side]=[...(state.angles['foot'+side]??[0,0,0])]
        foot[1]=-angles['thigh'+side][1]-angles['calf'+side][1]
      }
      return {...state,detail,...(pose&&{pose:'relaxed',angles}),...(pose&&detail.proportionVersion===2&&{fittedArms:true})}
    }}
}

// An unregistered drawing gets its paper margins removed by drawingView.
// Preserve the actual placement for the Before score and for a rejected
// fit. setCamera also updates the projection closure used by the scorer.
function drawingFrames(state,views){
  const seed=views.map(v=>({...v.placement}))
  const saved=views.map((v,i)=>{
    const item=state.attachments?.[v.key]
    if(!item)return seed[i]
    const {x,y,height,camera}=item
    return {x,y,height,camera}
  })
  const normalized=saved.some((p,i)=>p.x!==seed[i].x||p.y!==seed[i].y||p.height!==seed[i].height)
  function restore(frames){
    views.forEach((v,i)=>{
      const {x,y,height,camera}=frames[i]
      Object.assign(v.placement,{x,y,height})
      v.setCamera(camera)
    })
  }
  return {normalized,reset:()=>restore(saved),start:()=>restore(seed)}
}

export async function fitDrawing(ctx,state,views,pose,progress,visible){
  if(!views.some(v=>!v.side))return {error:'Add a front or back drawing to measure the body.'}
  if(pose&&(state.poseOffsets||state.poseGround!=null||Object.keys(state.translations).length||state.amount!==100))
    return {error:'Use a full-strength unoffset pose or choose Body only.'}
  const {body}=ctx,model=s=>ctx.fitIdentity(false,s)
  const score=m=>views.map(v=>v.score(m))
  const base=model(state),height=extent(base.positions)[1]
  const calibrate=state.look?.calibrateDrawings!==false
  const frames=drawingFrames(state,views)
  if(frames.normalized)frames.reset()
  const baseline=drawingQuality(body,views,base)
  if(frames.normalized)frames.start()
  const original=baseline.map(row=>row.full)
  const registered=calibrate&&registerDrawings(views)
  const before=registered||frames.normalized?score(base):original
  const support=supportFeet(body,base,views)
  // Coarse width/depth observations require axial cross sections. A
  // manually rotated drawing is still valid for the projected passes.
  const axial=views.filter(axialDrawing)
  const obs=observations(axial)
  if(!axial.some(v=>!v.side))return {error:'Use a straight front or back view for the first body measurements.'}
  if(obs.filter(o=>o.field==='armOut').length<12)return {error:'Use a standing drawing with the arms clear of the waist.'}
  const hand=body.jointNames.indexOf('hand_l')*3
  if(!pose&&Math.abs(base.joints[hand+1]-height*.54)>height*.14)
    return {error:'Lower the arms first or choose Body + pose.'}
  const armRows=obs.filter(o=>o.field==='armOut')
  const tip=height*Math.min(...armRows.map(o=>o.i))/stations
  const side=views.find(v=>v.side)
  const footEdges=axial.includes(side)?Array.from({length:30},(_,i)=>side.cuts(.002+i*.0015)).flat():[]
  const toes=Math.min(...footEdges.map(a=>a[0])),heels=Math.max(...footEdges.map(a=>a[1]))
  const controls=parameters(state,axial,pose)
  let best
  controls.valid=(_,m)=>support.valid(m)&&
    !folded(body.triangles,base.restPositions,m.restPositions,body.vertexCount)
  controls.observe=(s,m)=>{
    const after=score(m)
    if(!improvesOutline(before,after))return
    const gain=after.reduce((a,b,i)=>a+b-before[i],0)
    if(!best||best.gain<gain)best={state:s,after,gain}
  }
  function evaluate(s){
    const m=model(s),rows=sections(body,m,height)
    const residual=obs.map(({i,field,value,weight})=>{
      const r=rows[i]
      let d=field==='clearance'?Math.max(0,r.armIn-r.outer-value):r[field]-value
      // If the arm ends above this cut, the endpoint term takes over.
      if(!Number.isFinite(d)||!rows[i][field]&&field==='armOut')d=0
      return 1000*weight*d*Math.sqrt(2/(1+Math.hypot(1,d/.018)))
    })
    if(footEdges.length){
      let toe=-Infinity,heel=Infinity
      for(let i=0;i<body.anchor.length;i+=3)if(body.anchor[i+1]<.1){
        toe=Math.max(toe,m.positions[i+2]);heel=Math.min(heel,m.positions[i+2])
      }
      residual.push((toe+toes)*1150,
        (heel+heels)*1150)
    }
    let end=Infinity
    for(let i=0;i<body.anchor.length;i+=3)
      if(body.anchor[i]>.38&&body.anchor[i+1]>.8)end=Math.min(end,m.positions[i+1])
    residual.push((end-tip)*1350,(m.joints[hand+1]-tip-.091*height)*970)
    return {model:m,residual}
  }
  const seed=controls.change(controls.initial),first=model(seed)
  if(controls.valid(seed,first))controls.observe(seed,first)
  await solve(controls,evaluate,(n,i,total)=>progress('Fitting drawing · pass '+(n+1)+(total?' · '+(i+1)+'/'+total:'')))
  // Estimate projection on the coarse shape, then remeasure the fine
  // sections through the same lenses that the reference board will use.
  let candidate=best?.state??state
  const cameras=calibrate?await refineDrawingCameras(ctx,candidate,views,progress,visible):new Map()
  for(const view of views)if(cameras.has(view.key))view.setCamera(cameras.get(view.key))
  // Score the starting body again through the proposed lenses. A better
  // projection must not be counted as an improvement in body geometry.
  const moved=frames.normalized||registered||cameras.size>0
  const fixed=moved?drawingQuality(body,views,model(state)):baseline
  const shared=fixed.map(row=>row.full)
  let after=score(model(candidate))
  function tryPass(next){
    if(next===candidate)return
    const m=model(next)
    if(!controls.valid(next,m))return
    const result=score(m)
    if(result.some((v,i)=>v<after[i]-.0005))return
    if(result.reduce((sum,v,i)=>sum+v-after[i],0)>0){
      candidate=next
      after=result
    }
  }
  // A small stagger reveals the farther leg. Accept it together with
  // the depth correction so it cannot simply broaden the side profile.
  const prior=candidate
  const stance=pose?await refineStance(ctx,candidate,views,progress):candidate
  async function contour(seed){
    const shaped=side?shapeBack(body,seed,model(seed)):seed
    tryPass(await refineContour(ctx,shaped,views,progress,visible))
    if(shaped!==seed&&candidate===prior)tryPass(await refineContour(ctx,seed,views,progress,visible))
  }
  await contour(stance)
  if(stance!==prior&&candidate===prior)await contour(prior)
  if(pose)tryPass(await refineHands(ctx,candidate,views,progress))
  tryPass(await refineFeet(ctx,candidate,views,progress,pose))
  if(views.some(v=>v.camera))tryPass(await refineFeet(ctx,candidate,views,progress,pose,true))
  // The arms can hide the lower ribs in profile. Favor a continuous
  // posterior curve only if the three observed outlines stay intact.
  if(side&&views.some(v=>v.angle==='Back')){
    const shaped=backDefinition(body,candidate,model(candidate))
    if(shaped!==candidate){
      const source=candidate.detail.localContours
      const next=shaped.detail.localContours
      // The lower rib margin can emerge from behind the arm. Back off
      // only the inferred controls, leaving every authored value intact.
      for(const weight of [1,.65,.35]){
        const localContours={...source}
        for(const [k,value] of Object.entries(next)){
          if(source[k]==null)localContours[k]=+(value*weight).toFixed(2)
        }
        const trial={...candidate,detail:{...candidate.detail,localContours}}
        const projected=model(trial)
        if(!controls.valid(trial,projected))continue
        const result=score(projected)
        if(result.every((v,i)=>v>=after[i]-.0005)){
          candidate=trial
          after=result
          break
        }
      }
    }
  }
  // Evaluate the same shared pose in every view. If the shape fails a
  // guard, a safe camera-only gain or a separate gesture may still exist.
  const gain=improvesOutline(original,after)&&improvesOutline(shared,after)
  const quality=gain&&drawingQuality(body,views,model(candidate))
  let unchanged
  if(!gain||!preservesQuality(baseline,quality)||!preservesQuality(fixed,quality)){
    candidate=state
    if(moved&&improvesOutline(original,shared)&&preservesQuality(baseline,fixed)){
      after=shared
    }else{
      frames.reset()
      after=original
      unchanged=gain?'Kept the previous fit. A better overall outline lost detail in an already fitted region.':
        'No safe improvement across the drawing views.'
    }
  }
  const checkArm=!!(pose&&side&&calibrate&&state.look?.sideArmPose!==false&&candidate.pose==='relaxed')
  const priorArm=state.attachments?.[side?.key]?.armPose
  const armPose=checkArm?await fitSideArms(ctx,candidate,side,progress):null
  if(unchanged&&(armPose===null||armPose===priorArm))return {unchanged}
  if(armPose)side.placement.armPose=armPose
  const count=(fields,key)=>fields.filter(({id})=>
    (state.detail[key]?.[id]??0)!==(candidate.detail[key]?.[id]??0)).length
  const changed=count(proportions,'proportions')+count(contourControls,'localContours')+
    ['neckBack','shoulderBlade'].filter(k=>state.detail.survey?.[k]!==candidate.detail.survey?.[k]).length+
    Number(state.pose!==candidate.pose||state.fittedArms!==candidate.fittedArms||JSON.stringify(state.angles)!==JSON.stringify(candidate.angles))+
    Number(JSON.stringify(state.digits)!==JSON.stringify(candidate.digits))
  return {state:candidate,placements:views.map(v=>[v.key,v.placement]),
    info:{mode:'drawing',before:original,after,changed,registered:!unchanged&&registered,
      cameras:unchanged?0:cameras.size,sideArms:!!armPose,clearArm:!!priorArm&&armPose===undefined}}
}
