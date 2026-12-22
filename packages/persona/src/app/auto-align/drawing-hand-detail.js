import {solve} from './solve.js'
import {armOverlap,profileMask,facingMask} from './drawing-hand-mask.js'
import {crossedFingers} from './drawing-intersections.js'
import {digitControls} from '../../extremities/controls.js'
import {measureExtremity} from '../../extremities/measure.js'
import {folded} from '../../precision/solve/step.js'

const limits=new Map(digitControls.filter(c=>c.area==='Hands').map(c=>[c.id,c]))
const local=(s,k)=>s.digits.left?.[k]!=null||s.digits.right?.[k]!=null

// A pose change can move a fingertip several pixels without changing
// the outer outline of the person. Locate the ends of the individual
// fingers in the ink. Only use a separated thumb or a confirmed series
// of index, ring and little finger divisions.
export function profileTargets(view,trace,crop){
  const {w,origin,stature,g}=view.ink,{placement}=view
  const {step,rows,bottom,ends,tip}=trace,size=stature/step
  const x=u=>w/2+(origin.x+u-placement.x)/step
  const center=r=>(x(r.lo)+x(r.hi))/2
  const targets=[]
  const wrist=Math.round(.092*size),r=rows[wrist]
  if(!r)return targets
  const seam=[]
  for(let i=Math.ceil(x(r.lo))+2;i<x(r.hi)-2;i++){
    let darkest=145,line
    for(let j=wrist-Math.round(size*.012);j<=wrist+size*.012;j++){
      const v=g[(bottom-1-j)*w+i]
      if(v<darkest){darkest=v;line=j}
    }
    if(line!=null)seam.push(line)
  }
  if(seam.length>(x(r.hi)-x(r.lo))*.5){
    const j=seam.sort((a,b)=>a-b)[seam.length>>1]
    targets[0]=[center(rows[j]),bottom-.5-j]
  }
  targets[3]=[center(rows[0]),bottom-.5]
  const {left,top,width,pixels}=crop
  const at=(i,j)=>pixels[(j-top)*width+i-left]
  for(let i=Math.round(size*.018);i<size*.05;i++){
    const lo=x(rows[i].lo)
    if(x(rows[i-1].lo)-lo<size*.004)continue
    const y=bottom-1-i
    let a=Math.floor(lo),b=a
    while(at(a-1,y))a--
    while(at(b+1,y))b++
    if(b-a<size*.012){targets[1]=[(a+b+1)/2,y+.5];break}
  }
  ends.forEach((level,k)=>{
    const row=rows.find(r=>r.centers?.length>=Math.max(3,k+1))
    if(!row)return
    const mid=x(row.centers[k]),j=bottom-1-Math.round((level-tip)/step)
    for(let y=Math.min(bottom-1,j+3);y>=j-3;y--){
      const columns=[]
      for(let col=Math.floor(mid-size*.002);col<=mid+size*.002;col++)
        if(at(col,y))columns.push(col)
      if(columns.length){targets[k+2]=[(columns[0]+columns.at(-1)+1)/2,y+.5];break}
    }
  })
  return targets
}

const armMoves=[
  ['upperarm',1,2.5],['lowerarm',1,3.5],['hand',2,7],
  ['lowerarm',0,4],['hand',0,4],['hand',1,2],
  ['upperarm',2,.4],['lowerarm',2,.55],['upperarm',0,3]
]
const fingerMoves=[
  ['thumbBase',null,3],['thumbMcp',null,5],['thumbIp',null,6],
  ['thumbSpread',null,3],['thumbRoll',null,6],
  ...['index','middle','ring','pinky'].flatMap(id=>[
    [id+'Spread',null,2.5],[id+'Mcp',null,5],[id+'Pip',null,6],[id+'Dip',null,4]
  ])
]

function poseChange(s,name,axis,delta){
  if(axis==null){
    const c=limits.get(name),value=+((s.digits[name]??0)+delta).toFixed(2)
    if(c?.kind!=='pose'||value<c.min||value>c.max||local(s,name))return
    return {...s,digits:{...s.digits,[name]:value}}
  }
  const angles={...s.angles}
  for(const tag of ['_l','_r']){
    const key=name+tag,v=[...(angles[key]??[0,0,0])]
    v[axis]=+(v[axis]+delta).toFixed(2)
    if(!Number.isFinite(v[axis])||Math.abs(v[axis])>360)return
    angles[key]=v
  }
  return {...s,angles}
}

function poseOverrides(state,fit){
  const angles={},digits={}
  for(const [bone] of armMoves)for(const tag of ['_l','_r']){
    const key=bone+tag,v=fit.angles[key]
    if(v?.some((x,i)=>x!==(state.angles[key]?.[i]??0)))angles[key]=v
  }
  for(const [id] of fingerMoves)if((fit.digits[id]??0)!==(state.digits[id]??0))digits[id]=fit.digits[id]
  if(Object.keys(angles).length||Object.keys(digits).length)return {angles,digits}
}

// An old gesture is absolute. Reapply it to the current shape and stance,
// preserving edits on individual hands, before comparing it with a new fit.
function savedArmState(state,pose){
  if(!pose?.angles||!pose.digits)return
  for(const [key,v] of Object.entries(pose.angles)){
    if(!/^(upperarm|lowerarm|hand)_[lr]$/.test(key)||!Array.isArray(v)||v.length!==3||
      !v.every(n=>Number.isFinite(n)&&Math.abs(n)<=360))return
  }
  for(const [key,v] of Object.entries(pose.digits)){
    const c=limits.get(key)
    if(c?.kind!=='pose'||!Number.isFinite(v)||v<c.min||v>c.max||local(state,key))return
  }
  return {...state,angles:{...state.angles,...pose.angles},digits:{...state.digits,...pose.digits}}
}

// Profile-only observation pose. All probes are real joint rotations.
// The returned patch contains absolute angles and gesture controls only.
export async function profileArmPose(ctx,state,view,base,trace,progress){
  if(!base.restPositions||!base.restJoints||!base.restRotations)return null
  const {body}=ctx,crop=profileMask(view,trace)
  const measure=armOverlap(body,view,crop)
  if(!measure)return null
  const targets=profileTargets(view,trace,crop)
  const project=view.pointFor(),{placement,mask:{w,h}}=view,px=h/placement.height
  const wrist=body.jointNames.indexOf('hand_l')
  const farWrist=body.jointNames.indexOf('hand_r')
  const tips=measureExtremity(body,base,'Hands','left').rows.map(r=>r.tip)
  function inspect(model){
    const {score,regions:[upper,forearm,joint,palm,fingers]}=measure(model)
    if(!(score>.55&&palm>.3&&fingers>.15))return
    let error=0
    targets.forEach(([x,y],i)=>{
      const p=i?project(model.positions,tips[i-1]):project(model.joints,wrist)
      error+=Math.hypot(w/2+(p.x-placement.x)*px-x,h-(p.y-placement.y)*px-y)
    })
    return {score,palm,fingers,forearm,joint,
      merit:.55*upper+.7*forearm+.3*joint+.55*palm+.85*fingers-2.2*error/(px*view.stature)}
  }
  const initial=inspect(base)
  if(!initial)return null
  let best=state,current=initial
  // Always evaluate the actual probe, even if the view is currently
  // displaying an earlier fitted gesture. The live rig reuses its buffers.
  const score=m=>view.scoreShared?view.scoreShared(m):view.score(m)
  const before=score(base),epsilon=.00018
  const improves=r=>r.score>initial.score&&r.palm+r.fingers>initial.palm+initial.fingers+.005&&
    r.forearm>initial.forearm-.012
  function probe(model,merit){
    // A small radial change is enough to lift a wrist in perspective.
    // Keep both wrists clear, including the one hidden in the drawing.
    const clearance=view.stature*.12
    if(!(model.joints[wrist*3]>=clearance)||farWrist>=0&&!(model.joints[farWrist*3]<=-clearance))return
    const result=inspect(model)
    if(!result||!(result.merit>merit+epsilon)||result.joint<initial.joint-.032)return
    if(!crossedFingers(body,model.positions))return result
  }
  const saved=state.attachments?.referenceSide?.armPose
  const prior=savedArmState(state,saved)
  let retained
  if(prior){
    const model=ctx.fitIdentity(false,prior)
    const result=probe(model,initial.merit)
    if(result&&improves(result)&&score(model)>=before-.0002)retained=result
  }
  const options=[]
  async function search(moves,steps){
    for(const scale of steps){
      for(const [name,axis,step] of moves){
        await progress('Matching the side arm pose')
        const start=best
        for(const d of [-scale*step,scale*step]){
          const next=poseChange(start,name,axis,d)
          if(!next)continue
          const result=probe(ctx.fitIdentity(false,next),current.merit)
          if(!result)continue
          best=next;current=result
        }
      }
      if(improves(current)&&(!retained||current.merit>retained.merit+epsilon)&&best!==options.at(-1))
        options.push(best)
    }
  }
  await search(armMoves,[1,.7,.4,.25])
  await search([...fingerMoves,...armMoves],[1,.65,.35,.18])
  const peak=options.at(-1)
  for(const candidate of options.reverse()){
    if(score(ctx.fitIdentity(false,candidate))>=before-.0002)return poseOverrides(state,candidate)
  }
  if(retained)return saved
  if(!peak)return
  // The hand may match the ink while the elbow protrudes past the body.
  // Counter-rotate the forearm to move the elbow with little fingertip
  // travel. Try this only when every local fit failed the whole outline.
  let recovered,merit=initial.merit
  for(const d of [-.2,.2,-.4,.4]){
    await progress('Checking the side elbow against the outline')
    const shoulder=poseChange(peak,'upperarm',2,d)
    const next=shoulder&&poseChange(shoulder,'lowerarm',2,-1.5*d)
    if(!next)continue
    const model=ctx.fitIdentity(false,next),result=probe(model,merit)
    if(result&&improves(result)&&score(model)>=before-.0002){
      recovered=next
      merit=result.merit
    }
  }
  if(recovered)return poseOverrides(state,recovered)
}

// A second rounded tip beside the longest digit makes the projected
// index visible. A smooth edge could belong to any finger.
export function outerTip({rows,step,tip},height){
  for(let j=2;j<rows.length-2&&j*step<height*.014;j++){
    const edge=rows[j].hi,jump=edge-rows[j-1].hi
    if(jump<height*.004||jump>height*.015)continue
    if(Math.abs(edge-rows[j+2].hi)>height*.003)continue
    return [edge-step*.5,tip+j*step]
  }
}

// The index can fold behind the middle finger in the silhouette solve.
// Require matching observations on both hands and a visible depth track
// in profile. Probe the rig for the flexion, splay and length together.
async function indexSeed(ctx,source,seed,base,traces,profile,progress){
  const front=traces.filter(t=>t.view.angle==='Front')
  const {view,trace}=profile
  if(front.length!==2||trace.ends[0]==null)return seed
  const targets=front.map(t=>outerTip(t.trace,view.stature))
  const i=front.findIndex(t=>t.sign===1)
  if(i<0||!targets.every(Boolean)||Math.abs(targets[0][0]-targets[1][0])>view.stature*.005)return seed
  const {view:v}=front[i],[x,y]=targets[i]
  const project=v.pointFor(),depth=view.pointFor()
  const tip=measureExtremity(ctx.body,base,'Hands','left').rows[1].tip
  const z=trace.rows.find(r=>r.centers?.length===4)?.centers[0]
  if(z==null||project(base.positions,tip).x-v.origin.x>=x-view.stature*.006)return seed
  const fields=[['indexMcp',4],['indexSpread',2],['indexLength',2]]
  if(fields.some(([key])=>source.digits[key]!=null||local(source,key)))return seed
  function change(d){
    const digits={...seed.digits}
    fields.forEach(([key,step],i)=>{
      const c=limits.get(key)
      digits[key]=Math.max(c.min,Math.min(c.max,+((digits[key]??0)+step*d[i]).toFixed(2)))
    })
    return {...seed,digits}
  }
  const params=[{lo:-5,hi:2},{lo:-4,hi:4},{lo:-4,hi:4}]
  function evaluate(s){
    const model=ctx.fitIdentity(false,s)
    const p=project(model.positions,tip),q=depth(model.positions,tip)
    return {model,residual:[(p.x-v.origin.x-x)*900,(p.y-v.origin.y-y)*500,(q.x-view.origin.x-z)*850]}
  }
  const {state}=await solve({params,change,probe:1,penalty:.4,iterations:3,quantum:.02},
    evaluate,()=>progress('Locating the index fingertips'))
  return state
}

// At the scale of the tips, a small rotation opens or closes gaps in
// just a handful of pixels. Evaluate those pixels in all three images.
const detailMoves=[
  ['middleMcp',1.5],['ringMcp',2],['indexDip',3],['ringDip',3],
  ['indexDepth',5],['middleDepth',6],['ringDepth',6],['pinkyDepth',5],
  ['pinkySpread',1.8],['ringSpread',1.7],['indexSpread',1.2],
  ['pinkyLength',2],['ringLength',5],['indexLength',2],['middleLength',3],
  ['indexMcp',1],['indexPip',1.8],['middlePip',1.8],['ringPip',1.8],['pinkyMcp',1.8],['pinkyPip',1.5],
  ['thumbPlacement',1.8],['thumbMcp',4],['thumbIp',5],['thumbBase',2.5],['thumbLength',4],
  ['thumbDepth',4],['thumbSpread',1.5],['thumbRoll',5],['thumbWidth',4],['thumbReach',1],
  ['thenar',.6],['hypothenar',.6],['wristDepth',2],['wristWidth',2]
]

export async function polishHands(ctx,source,seed,traces,progress){
  const profile=traces.find(t=>t.trace.profile)
  if(!profile)return seed
  const {body}=ctx,{view,trace}=profile
  const crop=profileMask(view,trace),side=armOverlap(body,view,crop)
  if(!side)return seed
  const facing=traces.filter(t=>!t.trace.profile)
  if(facing.length!==4)return seed
  const compare=facing.map(({view:v,trace,sign})=>
    armOverlap(body,v,facingMask(v,trace,v.angle==='Back'?-sign:sign),sign))
  if(compare.some(f=>!f))return seed
  const front=[],back=[]
  facing.forEach(({view:v},i)=>(v.angle==='Back'?back:front).push(compare[i]))
  if(front.length!==2||back.length!==2)return seed
  const views=[...new Set(traces.map(t=>t.view))]
  const model=s=>ctx.fitIdentity(false,s),base=model(seed)
  if(!base.restPositions||!base.restJoints||!base.restRotations)return seed
  function measure(m){
    const [,,joint,palm,fingers]=side(m).regions
    const mean=pair=>(pair[0](m).score+pair[1](m).score)/2
    return [mean(front),mean(back),joint,palm,fingers]
  }
  const rest=base.restPositions.slice(),initial=measure(base),full=views.map(v=>v.score(base))
  if(initial.some(x=>!(x>.45)))return seed
  const thumb=profileTargets(view,trace,crop)[1]
  const tip=measureExtremity(body,base,'Hands','left').rows[0].tip
  const project=view.pointFor(),{placement,mask:{w,h}}=view,unit=placement.height/h
  function thumbError(m){
    if(!thumb)return 0
    const p=project(m.positions,tip)
    const dx=p.x-placement.x+(w/2-thumb[0])*unit,dy=p.y-placement.y-(h-thumb[1])*unit
    return Math.hypot(dx,dy)/view.stature
  }
  const error=thumbError(base),options=[]
  let best=await indexSeed(ctx,source,seed,base,traces,profile,progress)
  function inspect(m){
    const [f,b,w,p,t]=measure(m).map((x,i)=>x-initial[i])
    // Prevent a small improvement to finger depth costing either the
    // front or rear view its thumb gap.
    const loss=300*(Math.min(0,f)**2+Math.min(0,b)**2)
    const gain=1.64*(error-thumbError(m))+.8*(f+b)+.22*w+.73*p+.85*t-loss
    const valid=gain>0&&f>=-.001&&b>=-.001&&w>=-.005&&.56*p+.44*t>=0
    return {gain,valid}
  }
  let merit=best===seed?0:inspect(model(best)).gain
  for(const scale of [1,.5]){
    for(const [key,step] of detailMoves){
      const control=limits.get(key)
      if(!control||source.digits[key]!=null||local(source,key))continue
      await progress('Refining finger separation and wrist contours')
      const start=best
      for(const d of [-scale*step,scale*step]){
        const value=+((start.digits[key]??0)+d).toFixed(2)
        if(value<control.min||value>control.max)continue
        const next={...start,digits:{...start.digits,[key]:value}}
        const m=model(next)
        const {gain,valid}=inspect(m)
        if(!(gain>merit+.00003))continue
        if(crossedFingers(body,m.positions))continue
        best=next;merit=gain
        if(valid)options.push(best)
      }
    }
  }
  // Keep the shared mesh safe in its bind and posed states. Also check
  // the whole outline, in case an apparent gain came from the crop edge.
  for(const s of options.reverse()){
    const m=model(s)
    if(folded(body.triangles,rest,m.restPositions,body.vertexCount))continue
    if(crossedFingers(body,m.restPositions))continue
    if(views.every((v,i)=>v.score(m)>=full[i]-.00012))return s
  }
  return seed
}
