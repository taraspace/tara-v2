import {Vector3} from 'three'
import {poseDrag} from './ik.js'

const point=(data,index)=>new Vector3().fromArray(data,3*index)
const joint=(body,model,id)=>point(model.joints,body.jointNames.indexOf(id))
const indices={hand:/^(hand|thumb|index|middle|ring|pinky)_/,foot:/toe|^ball|^foot/,calf:/^(knee|thigh|calf)/}

// Bind a patch on the fitted rest skin, never the closest part of the
// entire posed body. In particular a bent leg can cover its own knee.
export function bindSupport(body,model,id,direction,level){
  const [part,side]=id.split('_'),index=body.jointNames.indexOf(id)
  if(index<0||!indices[part]||!model.skin||!/^[-+][xyz]$/.test(direction))return
  const {offsets,jointIds}=model.skin,vertices=[]
  const rest=model.restPositions,centre=point(model.restJoints,index)
  const radius=part==='calf'?centre.distanceTo(point(model.restJoints,body.jointNames.indexOf('thigh_'+side)))*.20:Infinity
  const match=body.jointNames.map(n=>n.endsWith('_'+side)&&indices[part].test(n))
  for(let i=0;i<rest.length/3;i++){
    if(match[jointIds[offsets[i]]]&&point(rest,i).distanceTo(centre)<=radius)vertices.push(i)
  }
  if(!vertices.length)return
  const lock={id,vertices,axis:direction[1],sign:direction[0]==='-'?-1:1,level:0}
  lock.level=level??supportError(model,lock)
  if(Number.isFinite(lock.level))return lock
}

export function supportError(model,{vertices,axis,sign,level}){
  const offset='xyz'.indexOf(axis)
  let edge=-Infinity
  for(const i of vertices)edge=Math.max(edge,sign*model.positions[3*i+offset])
  return sign*edge-level
}

// The knee travels on a sphere. Move on the plane's intersection with
// that sphere instead of stretching the thigh to reach a world point.
function correction(body,model,lock){
  const {id,axis}=lock,delta=new Vector3()
  delta[axis]=-supportError(model,lock)
  if(!id.startsWith('calf_'))return delta
  const link=joint(body,model,id).sub(joint(body,model,id.replace('calf','thigh')))
  const length=link.length(),height=Math.min(length,Math.max(-length,link[axis]+delta[axis]))
  const aim=link.clone()
  aim[axis]=0
  if(aim.lengthSq()<1e-12)aim[axis==='z'?'x':'z']=1
  aim.setLength(Math.sqrt(Math.max(0,length*length-height*height)))
  aim[axis]=height
  return aim.sub(link)
}

// One lock per chain. Re-evaluate the fitted skin after each pass: soles,
// knee folds and the editor's floor correction are not rigid joint offsets.
// Keep the best feasible pose, including the input if a goal is unreachable.
export function solveSupports(body,state,locks,evaluate){
  if(!locks.length)return {state,residual:0}
  let best=state,model=evaluate(best)
  const error=m=>Math.hypot(...locks.map(lock=>supportError(m,lock)))
  let residual=error(model)
  for(let step=0;step<5&&residual>.0001;step++){
    const next={...best,angles:{...best.angles}}
    for(const lock of locks){
      if(Math.abs(supportError(model,lock))<.00005)continue
      const drag=poseDrag({body,model,s:next},lock.id,null,{mirror:false,fixed:true})
      drag(next,correction(body,model,lock))
    }
    const candidate=evaluate(next),after=error(candidate)
    if(!(after<residual-1e-7))break
    best=next;model=candidate;residual=after
  }
  return {state:best,residual}
}
