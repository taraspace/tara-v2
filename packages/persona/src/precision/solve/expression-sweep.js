import {expressions} from '../../head/catalog.js'
import {Vector3} from 'three'

// Match the projected area guard in src/precision/solve/step.js. A large
// rotation alone can reduce this ratio, so inspect flags before editing.
const threshold=.07
export function projectedAreas(triangles,control,candidate){
  if(control.length!==candidate.length||control.length%3||triangles.length%3||
    !control.every(Number.isFinite)||!candidate.every(Number.isFinite))throw Error('Invalid head geometry')
  const a=new Vector3(),b=new Vector3(),c=new Vector3(),p=new Vector3(),q=new Vector3()
  function cross(out,v,i,j,k){
    a.fromArray(v,i)
    return out.crossVectors(b.fromArray(v,j).sub(a),c.fromArray(v,k).sub(a))
  }
  let min=Infinity,vertices,measured=0,degenerate=0,low=0,reversed=0
  for(let i=0;i<triangles.length;i+=3){
    const u=triangles[i]*3,v=triangles[i+1]*3,w=triangles[i+2]*3
    // The rig's shared topology also contains neck seams and body triangles.
    if(Math.max(u,v,w)>=control.length)continue
    const area=cross(p,control,u,v,w).lengthSq()
    if(area<=1e-16){degenerate++;continue}
    const ratio=p.dot(cross(q,candidate,u,v,w))/area
    if(!Number.isFinite(ratio))throw Error('Invalid triangle')
    measured++
    if(ratio<min){min=ratio;vertices=[u/3,v/3,w/3]}
    if(ratio<threshold)low++
    if(ratio<0)reversed++
  }
  if(!measured)throw Error('No usable head triangles')
  return {measured,degenerate,low,reversed,min,vertices}
}

export function sweep(triangles,evaluate,baseline,candidate,channel='blink'){
  const control=expressions.find(c=>c.id===channel)
  if(!control)throw Error('Unknown expression channel '+channel)
  const poses=[]
  for(let i=control.min*100;i<=control.max*100;i++)poses.push({[channel]:i/100})
  const steps=poses.length
  poses.push('smile','laugh','teeth','surprise','concern','browQuery','browFurrow',
    {blinkL:1},{blinkR:1},{squint:.7,smile:.5},{smile:.8,blink:1,jawOpen:.4},
    {lookX:-.75},{lookX:.75},{lookY:-.75},{lookY:.75},{jawOpen:.65})
  const run=(head,expression)=>evaluate({...head,expression,rawExpression:{}})
  const references=poses.map(expr=>run(baseline,expr).slice())
  const flags=[]
  let worst,flaggedSteps=0
  for(const [i,expression] of poses.entries()){
    const row={expression,...projectedAreas(triangles,references[i],run(candidate,expression))}
    if(!worst||row.min<worst.min)worst=row
    if(row.low){
      if(i<steps)flaggedSteps++
      flags.push(row)
    }
  }
  return {channel,threshold,steps,flaggedSteps,extraPoses:poses.slice(steps),worst,flags}
}
