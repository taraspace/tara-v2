import {Vector3} from 'three'
import {clamp} from '../math/mesh.js'

// Retain the asynchronous editor entry point. All operations are local now.
export async function enableHandleMath(){}

const axes=[new Vector3(1,0,0),new Vector3(0,1,0),new Vector3(0,0,1)]
const {fround}=Math
function project(ray,normal,offset=0){
  const d=ray.direction.dot(normal)
  if(Math.abs(d)<1e-10)return
  const t=(offset-ray.origin.dot(normal))/d
  if(t>=0)return ray.at(t,new Vector3())
}

// Outside the authored range retain a small amount of travel, up to one
// centimetre for translation or one degree for rotation.
function soft(value,min,max){
  const edge=clamp(value,min,max)
  return edge+Math.tanh(.2*(value-edge))
}

function axisDrag(press,axis,min,max){
  // The initial grab is on a finite shaft. The drag line through that
  // grab stays parallel to the shaft and extends past both endpoints.
  const grab=new Vector3()
  press.distanceSqToSegment(axis.clone().multiplyScalar(min),axis.clone().multiplyScalar(max),grab)
  return ray=>{
    const delta=ray.origin.clone().sub(grab)
    const direction=ray.direction.clone().addScaledVector(axis,-axis.dot(ray.direction))
    const length=direction.lengthSq()
    const t=length>1e-12?Math.max(0,-delta.dot(direction)/length):0
    return axis.clone().multiplyScalar(delta.addScaledVector(ray.direction,t).dot(axis))
  }
}

function ringDrag(press,i,radius,speed){
  const axis=axes[i],u=axes[(i+1)%3],v=axes[(i+2)%3]
  const start=project(press,axis)
  if(!start)return
  // The pointer can start anywhere across the thickness of the arc.
  // Measure angles on the parallel plane through the actual grab point.
  const grab=press.closestPointToPoint(start.setLength(radius),new Vector3())
  const angle=p=>Math.atan2(-p.dot(u),p.dot(v))
  const offset=axis.dot(grab),initial=angle(grab)
  return ray=>{
    const point=project(ray,axis,offset)
    if(!point)return
    const turn=(angle(point)-initial)*speed
    return Math.atan2(Math.sin(turn),Math.cos(turn))*180/Math.PI
  }
}

// Rays are in metres relative to the marker. Each event uses the original
// press, even when the viewport reuses its Ray object for subsequent events.
export function prepareHandle(key,info,{speed,limited=true,press,right,up,normal,radius,minAxis,maxAxis}){
  const kind=key[0],i=Number(key[1]),axis=axes[i]
  if(kind==='s'){
    const start=project(press,normal)
    const direction=right.clone().add(up)
    const low=limited?info.minScale:.05,high=limited?info.maxScale:5
    return ray=>{
      const point=start&&project(ray,normal)
      if(!point)return
      return {field:'scale',value:clamp(info.scale+2*point.sub(start).dot(direction),low,high)}
    }
  }
  if(kind==='r'){
    const drag=ringDrag(press,i,radius,speed)
    return ray=>{
      let angle=drag?.(ray)
      if(!Number.isFinite(angle))return
      const value=info.rotation.slice()
      if(limited)angle=soft(value[i]+angle,info.minRotation[i],info.maxRotation[i])-value[i]
      // Convert the bounded turn to the principal Euler range only after
      // limiting. The middle component (depth) spans +/-90 degrees.
      if(i===2)angle=Math.asin(Math.sin(angle*Math.PI/180))*180/Math.PI
      value[i]+=angle
      return {field:'rotation',value}
    }
  }
  const along=kind==='a'
  const drag=along?axisDrag(press,axis,minAxis,maxAxis):null
  const start=along?null:project(press,axis)
  // The fitted patch stores absolute centimetres as floats. Round at the
  // same boundary so a saved drag reopens at the same position.
  const cm=(value,j)=>fround(info.origin[j]+value*.1)
  const base=info.translation.map(cm),gain=fround(speed)
  return ray=>{
    const delta=along?drag(ray):start&&project(ray,axis)?.sub(start)
    if(!delta)return
    const value=base.map((position,j)=>{
      const active=along?i===j:i!==j
      if(active){
        const move=fround(100*delta.getComponent(j))
        position=fround(position+fround(move*gain))
        if(limited)position=fround(soft(position,cm(info.min[j],j),cm(info.max[j],j)))
      }
      return (position-info.origin[j])*10
    })
    return {field:'translation',value}
  }
}
