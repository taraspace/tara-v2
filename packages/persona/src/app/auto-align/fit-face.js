import {faceControls} from './controls.js'
import {register} from './geometry.js'
import {cameraDefaults} from '../reference-data.js'
import {solve} from './solve.js'

// Similarity fit at a prescribed roll. The centroid follows the moving
// head pivot. Scale and translation corrections are shared by all samples
// in this view, never by the other photograph.
function portraitFrame(rows,rotation,offset){
  const angle=-rotation*Math.PI/180,c=Math.cos(angle),s=Math.sin(angle)
  const rotate=({x,y})=>({x:c*x-s*y,y:s*x+c*y})
  const rotated=rows.map(r=>({...r,photo:rotate(r.photo)}))
  const base=register(rotated,false).placement
  const height=base.height*(1+offset[2]*.002)
  const x=base.x+offset[0]*.00025,y=base.y+base.height/2+offset[1]*.00025
  return {placement:{height,x,y,rotation},transform:p=>{
    const q=rotate(p)
    return {x:x+height*q.x,y:y+height*q.y}
  }}
}

const robust=(d,k)=>d*Math.sqrt(2/(1+Math.hypot(1,d/k)))
export function portraitResidual(view,m,offset,tilt){
  const {frame}=view
  const camera=offset[3]||offset[4]?{...cameraDefaults,frame,pivot:0,yaw:offset[3]/5,pitch:(offset[4]??0)/5}:undefined
  const {rows,point}=view.landmarks(m,camera)
  const {outline}=view,profile=view.angle!=='Front'
  // Profile roll and pitch are nearly interchangeable in an orthographic
  // view. Use the upright source for pose recovery. In shape-only mode
  // respect the previously aligned image and the existing posture.
  const rotation=profile?(tilt?0:view.rotation):register(rows,true).placement.rotation
  const {placement,transform}=portraitFrame(rows,rotation,offset)
  const residual=[]
  for(const {model,photo,weight,id} of rows){
    const target=transform(photo)
    const gain=Math.sqrt(weight)*1000
    // In profile the centreline points are inferred inside the face.
    // Prefer observed skin boundaries for their depth.
    const edge=profile&&outline&&[2935,17088,17148,2909,2905,12691,2879,16958,2977].includes(id)
    residual.push(robust((model.x-target.x)*gain,4)*(edge?.36:1),
      robust((model.y-target.y)*gain,4)*(edge?.65:1))
  }
  const errors=outline?.measure(m,point,transform)??[]
  for(const [i,d] of errors.entries()){
    const region=outline.samples[i].region
    // Landmark-only fallback and existing profile weights stay unchanged.
    const {observed}=outline.samples[i]
    const confidence=observed==null?1:observed?1.35:.55
    residual.push(confidence*robust(d,3)*({brow:.75,mouth:.65,nose:1.1,jaw:.95,chin:1,under:1}[region]))
  }
  // Match the direction of the edge as well as its location. Average
  // over a short arc to avoid fitting individual pixel steps.
  if(profile&&outline){
    for(const region of ['nose','chin','under']){
      const arc=errors.filter((_,i)=>outline.samples[i].region===region)
      const avg=start=>(arc[start]+arc[start+1]+arc[start+2])/3
      for(let i=6;i<arc.length;i+=2)residual.push(robust(avg(i-2)-avg(i-6),2)*1.5)
    }
  }
  if(camera)placement.camera=camera
  return {residual,placement,errors}
}

export async function fitFace(ctx,state,views,scope,progress){
  const base=faceControls(ctx,state,ctx.fitIdentity(false,state),views,scope)
  const params=base.params.slice(),pitch=state.angles.head?.[2]??0
  const tilt=scope==='face'&&views.some(v=>v.angle!=='Front'&&v.outline)
  const pitchIndex=params.length
  if(tilt)params.push({lo:Math.min(0,Math.max(-65,(-25-pitch)*5)),hi:Math.max(0,Math.min(65,(25-pitch)*5))})
  // Photographs need not be exactly 90 degrees apart. A small change
  // of azimuth shifts the visible eye relative to the midline in profile.
  // Use the side image as the pitch reference, so only the front camera
  // can have a different elevation. Never alter an existing camera.
  const first=params.length
  const frames=views.map(({angle,frame})=>{
    const start=params.length
    for(let i=0;i<3;i++)params.push({lo:-50,hi:50})
    if(tilt&&frame>=.05&&frame<=100){
      params.push({lo:-40,hi:40})
      if(angle==='Front')params.push({lo:-40,hi:40})
    }
    const end=params.length
    return x=>x.slice(start,end)
  })
  const controls={...base,params,iterations:7,refresh:3,penalty:.003,probe:4,change:x=>{
    const s=base.change(x.slice(0,base.params.length))
    if(tilt&&x[pitchIndex]){
      const head=[...(state.angles.head??[0,0,0])]
      head[2]=+(pitch+x[pitchIndex]/5).toFixed(1)
      s.angles={...state.angles,head}
    }
    s.frames=frames.map(f=>f(x))
    return s
  }}
  const measure=(s,m)=>views.map((view,i)=>portraitResidual(view,m,s.frames[i],tilt))
  // Find the best reference placement with identity and posture held
  // fixed. This is the baseline a deformation must beat. Otherwise a
  // change of crop alone could masquerade as a better face.
  const original=ctx.fitIdentity(false,state)
  const zero=new Float64Array(params.length)
  const align=await solve({params:params.slice(first),iterations:6,refresh:2,probe:3,penalty:controls.penalty,
    quantum:1,change:offsets=>{
      const x=zero.slice()
      x.set(offsets,first)
      return x
    }},x=>({residual:measure({frames:frames.map(f=>f(x))},original).flatMap(v=>v.residual)}),
    ()=>progress('Registering face views'))
  controls.initial=align.state
  const baseline=controls.change(align.state)
  const before=measure(baseline,original)
  const distance=({errors,placement})=>errors.reduce((sum,d)=>sum+Math.abs(d),0)/errors.length/placement.height
  const gap=values=>values.map((v,i)=>v.errors.length?distance(v)*views[i].pixels/1000:null)
  const prior=gap(before)
  let best
  controls.observe=(s,model,x,end)=>{
    const final=measure(s,model),after=gap(final)
    if(end>=align.end||after.some((d,i)=>d!=null&&d>prior[i]+.5))return
    best={state:s,final,after,end,changed:x.slice(0,first).filter(Boolean).length}
  }
  const result=await solve(controls,s=>{
    const model=ctx.fitIdentity(false,s)
    const residual=measure(s,model).flatMap(v=>v.residual)
    return {model,residual}
  },(pass,i,n)=>progress('Fitting face · pass '+(pass+1)+(n?' · '+(i+1)+'/'+n:'')))
  const {start,count}=result
  const {state:fitted,final,after,end,changed}=best??{state:baseline,final:before,after:prior,end:start,changed:0}
  const placements=views.map((view,i)=>[view.key,final[i].placement])
  const angle=fitted.angles.head?.[2]??0
  const info={mode:'face',changed,start,end,count,pitch:angle!==pitch?angle:undefined,before:prior,after}
  return {state:fitted,placements,info,valid:base.valid}
}
