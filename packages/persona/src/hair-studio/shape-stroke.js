import {Matrix4} from 'three'
import {N,stride} from './curves.js'

function append(path,x,y,depth,station){
  const p=path.at(-1)
  const distance=p?p.distance+Math.hypot(x-p.x,y-p.y):0
  path.push({x,y,distance,depth,station})
}

// Points are equally far along the drawn and original paths, regardless of
// pointer speed or spacing between knots. Retain the original depth.
function sample(path,distance){
  let a=0,b=path.length-1
  if(distance>=path[b].distance)return path[b]
  while(b-a>1){
    const mid=(a+b)>>1
    if(path[mid].distance<=distance)a=mid
    else b=mid
  }
  const p=path[a],q=path[b],t=(distance-p.distance)/(q.distance-p.distance)
  return {x:p.x+(q.x-p.x)*t,y:p.y+(q.y-p.y)*t}
}

// Trace the visible follower. Scissors redistribute points over the retained
// prefix while preserving each original integer station.
function suffix({points,fibers,perspective},hit){
  const path=[],start=hit.fiber*N
  append(path,hit.x,hit.y,hit.depth,hit.station)
  for(let j=hit.segment+1;j<N;j++){
    const k=start+j,i=k*3,station=fibers.times?.[k]??j
    if(station<=hit.station)continue
    if(perspective&&points[i+2]<=0)break
    append(path,points[i],points[i+1],points[i+2],station)
  }
  return path
}

// Freeze the camera basis and hit data once per stroke. Inverting the whole
// skull transform includes the actor's scale as well as its orientation.
export function shapeStroke(projection,hits,camera,root){
  const local=new Matrix4().copy(root.matrixWorld).invert().multiply(camera.matrixWorld).elements
  const m=camera.projectionMatrix.elements.slice()
  const sx=2/(m[0]*projection.w),sy=-2/(m[5]*projection.h)
  const locks=hits.map(hit=>({hit,path:suffix(projection,hit)}))
  return points=>{
    // Pen jitter can accumulate arc length while staying inside a click.
    if(!points.some(p=>Math.hypot(p.x-points[0].x,p.y-points[0].y)>=3))return
    const trace=[],changes=[]
    for(const p of points)append(trace,p.x,p.y)
    const drawn=trace.at(-1).distance
    for(const {hit,path} of locks){
      const end=path.at(-1),length=end.distance,tip=Math.ceil(end.station)
      if(!tip)continue
      const endOnly=length<3||tip-hit.station<=1
      const start=endOnly?Math.max(1,tip-2):Math.floor(hit.station)+1
      const raw=new Float64Array(stride)
      let index=0
      for(let j=start;j<=tip;j++){
        while(index+1<path.length&&path[index].station<j)index++
        const p=path[index]
        // Carry the untouched tail from the last traced point. Continuing
        // beyond the old tip lengthens the stroke. At the very tip, feather
        // the pull across its last knots to avoid a sharp hinge.
        const origin=endOnly||p.distance>drawn?sample(path,drawn):p
        const target=endOnly?trace.at(-1):sample(trace,p.distance*Math.max(1,drawn/length))
        const w=endOnly?(j-start+1)/(tip-start+1):1
        const scale=hit.weight*w*(m[15]-p.depth*m[11])
        const dx=(target.x-trace[0].x-origin.x+hit.x)*sx*scale
        const dy=(target.y-trace[0].y-origin.y+hit.y)*sy*scale
        for(let d=0;d<3;d++)raw[3*j+d]=local[d]*dx+local[d+4]*dy
      }
      // Smooth the displacement, leaving the authored wave intact on a
      // retraced stroke. Keep the drawn tip and the unedited prefix fixed.
      for(let pass=0;pass<2;pass++){
        const input=raw.slice()
        for(let k=start*3;k<tip*3;k++)raw[k]+=.21*(input[k-3]+input[k+3]-2*input[k])
      }
      // A cut between knots displays a blend of two guide displacements.
      // Split its residual between the two by the least-squares solution,
      // leaving an anchored lower knot fixed even on a very short cut.
      if(end.station!==tip){
        const b=end.station-(tip-1),a=start<tip?1-b:0
        for(let k=3*tip;k<3*tip+3;k++){
          const correction=(1-b)*(raw[k]-raw[k-3])/(a*a+b*b)
          raw[k-3]+=a*correction
          raw[k]+=b*correction
        }
      }
      let maximum=0
      for(let k=start*3;k<=tip*3;k+=3)maximum=Math.max(maximum,Math.hypot(raw[k],raw[k+1],raw[k+2]))
      if(!Number.isFinite(maximum)||maximum<.000005)continue
      const gain=1e5*Math.min(1,.18/maximum),shift=[start]
      for(let j=start;j<N;j++)for(let d=0;d<3;d++)
        shift.push(Math.round(raw[3*Math.min(j,tip)+d]*gain)||0)
      if(shift.some((v,i)=>i&&v))changes.push([hit.id,shift])
    }
    if(changes.length)return {op:'Shape',hits:changes}
  }
}

// These edits run before or after positional brushes in style() and children().
// They can stay in place when a new trace updates an earlier guide table.
const independent=new Set(['Tint','Untint','Refine','Scissors','Pin','Cut','Grow'])

// Compact additive traces without crossing a positional brush like Smooth.
// Each stroke still gets its own editor checkpoint for undo.
export function commitShape(groom,stroke){
  let index=groom.edits.length-1
  while(index>=0&&independent.has(groom.edits[index].op))index--
  const last=groom.edits[index]
  if(last?.op!=='Shape'){groom.edits.push(stroke);return}
  const changes=new Map(last.hits)
  for(const [id,path] of stroke.hits){
    const old=changes.get(id)
    if(!old){changes.set(id,path);continue}
    const sum=[Math.min(old[0],path[0])]
    for(let j=3*sum[0];j<stride;j++){
      const value=(j<old[0]*3?0:old[1+j-old[0]*3])+(j<path[0]*3?0:path[1+j-path[0]*3])
      if(Math.abs(value)>50000){groom.edits.push(stroke);return}
      sum.push(value)
    }
    if(sum.some((v,i)=>i&&v))changes.set(id,sum)
    else changes.delete(id)
  }
  if(changes.size)groom.edits[index]={op:'Shape',hits:[...changes]}
  else groom.edits.splice(index,1)
}
