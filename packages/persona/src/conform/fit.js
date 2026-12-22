import {attachPack} from '../platform/pack-reader.js'
// Matching-topology body conformation. Input and results use Y-up centimetres,
// before any heel correction. Only the packed rig defines basis or skin data.
import {deform} from '../epic/shape.js'
import {updateHelpers} from '../epic/bind.js'
import {packModel} from './fit-runtime.js'

const V=54412,B=342
const instances=new WeakMap()
async function background(model){
  // Pass only the trusted arrays needed by this solver to the dedicated
  // worker. The user's original rig and input coordinates remain usable.
  const worker=attachPack(new Worker(new URL('./fit-worker.js',import.meta.url),{type:'module',name:'Template fit'}))
  let sequence=0,failed
  const tasks=new Map()
  function request(payload,transfer=[]){
    return new Promise((resolve,reject)=>{
      if(failed){reject(failed);return}
      const id=++sequence
      tasks.set(id,{resolve,reject})
      try{worker.postMessage({id,...payload},transfer)}
      catch(error){tasks.delete(id);reject(error)}
    })
  }
  worker.onmessage=({data})=>{
    const task=tasks.get(data.id)
    if(!task)return
    tasks.delete(data.id)
    if(data.error)task.reject(Error(data.error))
    else task.resolve(data.value)
  }
  worker.onerror=event=>{
    failed=Error(event.message||'The template fitting worker stopped.')
    for(const task of tasks.values())task.reject(failed)
    tasks.clear()
    worker.terminate()
  }
  const root=new URL(import.meta.env?.BASE_URL||'./',document.baseURI).href
  const transfer=Object.values(model).filter(ArrayBuffer.isView).map(a=>a.buffer)
  try{await request({init:{model,root}},transfer)}
  catch(error){worker.terminate();throw error}
  return {run:cfg=>request({request:cfg}),jointDeltas:(...joints)=>request({joints}),estimate:(...estimate)=>request({estimate}),
    dispose:()=>{worker.terminate();for(const task of tasks.values())task.reject(Error('The template fitter closed.'));tasks.clear()}}
}
async function runtime(b){
  let task=instances.get(b)
  if(!task){
    task=(async()=>{
      const model=packModel(b)
      if(typeof window!=='undefined'&&typeof Worker==='function')return background(model)
      const {templateSolver}=await import('./fit-template.js')
      return templateSolver(model)
    })()
    instances.set(b,task)
    task.catch(()=>instances.delete(b))
  }
  return task
}
export async function releaseTemplateFit(b){
  const task=instances.get(b)
  if(!task)return
  instances.delete(b)
  const app=await task
  app.dispose?.()
}

function check(ok,msg){if(!ok)throw new RangeError(msg)}
function coordinates(p,n,name){
  check(p&&p.length===n*3&&typeof p.every==='function'&&p.every(x=>Number.isFinite(x)&&Math.abs(x)<=1e5),
    'Expected finite '+name+' XYZ triplets in centimetres.')
  return p instanceof Float32Array?p:Float32Array.from(p)
}
function quaternions(values){
  check(values?.length===4*B,'Expected 342 world-space XYZW quaternions.')
  const q=new Float32Array(values)
  for(let i=0;i<q.length;i+=4){
    const n=Math.hypot(q[i],q[i+1],q[i+2],q[i+3])
    check(Number.isFinite(n)&&n>1e-6,'Invalid input joint rotation.')
    for(let j=0;j<4;++j)q[i+j]/=n
  }
  return q
}
function mapping(ids,n){
  if(ids==null){
    check(n===V,'Body-only and sparse targets need combined vertex ids.')
    return null
  }
  check(ids.length===n,'Each template point needs one welded vertex id.')
  const seen=new Uint8Array(V),output=new Int32Array(n)
  for(let i=0;i<n;++i){
    const k=ids[i]
    check(Number.isInteger(k)&&k>=0&&k<V&&!seen[k],'Duplicate or out-of-range welded vertex id.')
    seen[k]=1
    output[i]=k
  }
  return output
}
function error(observed,ids,predicted){
  let sum=0,max=0
  const n=observed.length/3
  for(let i=0;i<n;++i){
    const j=3*i,k=3*(ids?ids[i]:i)
    const d=(observed[j]-predicted[k])**2+(observed[j+1]-predicted[k+1])**2+(observed[j+2]-predicted[k+2])**2
    sum+=d
    max=Math.max(d,max)
  }
  return {rmsMm:10*Math.sqrt(sum/n),maxMm:10*Math.sqrt(max)}
}
function bind(b,raw,scale,translationCm,positions){
  const joints=new Float32Array(3*B)
  for(let i=0,q=0;i<joints.length;++i){
    let value=b.jointBase[i]
    for(let j=b.shapeCount;j<raw.length;++j)value+=b.jointBasis[q++]*raw[j]
    joints[i]=scale*(value+translationCm[i%3])
  }
  if(b.native?.updateBind)b.native.updateBind(positions,joints)
  else updateHelpers(b,positions,joints)
  joints.fill(0,0,3)
  return joints
}

/**
 * Fit a welded combined template, or a subset mapped by ids[input] = combined.
 * Returned prior is the editor's 288-value symmetric projection. Keep raw for
 * bilateral differences. Scale and root translation are independent of raw.
 * Fitted positions precede retained detail. Reconstructed positions include it
 * in the target pose. Rest positions contain that detail in the neutral pose.
 * Optional jointRotations supplies 342 world XYZW quaternions. Alternatively
 * jointRotationsRad is 342 local XYZ Euler triplets in DNA coordinates.
 * The input rotations lock source drivers. estimateJoints applies
 * hand/foot volume fitting and orientation correction in the new rest frame.
 * For hard free poses robustPose permits a second, volume-initialized fit.
 * Disable it for a single five-step fit. diagnostics.poseRetry
 * records both errors and whether the second result was chosen.
 * No floor shift is implicit. All XYZ buffer values are centimetres.
 */
export async function fitTemplate(b,positionsCm,options={}){
  const {
    ids:sourceIds=null,jointsCm=null,scale=1,lockScale=false,lockTranslation=false,
    fitPose=true,fitRotation=fitPose,mask=false,strength=1,signal,
    estimateJoints=false,jointRotations=null,jointRotationsRad=null,robustPose=true
  }=options
  signal?.throwIfAborted()
  const count=positionsCm?.length/3
  check(Number.isInteger(count)&&count>=3&&count<=V,'Invalid template vertex count.')
  const positions=coordinates(positionsCm,count,'template'),ids=mapping(sourceIds,count)
  const targetJoints=jointsCm==null?null:coordinates(jointsCm,B,'joint')
  check(!jointRotations||!jointRotationsRad,'Use world quaternions or local Euler angles.')
  const inputAngles=jointRotations?quaternions(jointRotations):jointRotationsRad?coordinates(jointRotationsRad,B,'Euler angle'):null
  check(Number.isFinite(scale)&&scale>0&&scale<=100,'Invalid initial scale.')
  check(Number.isFinite(strength)&&strength>0&&strength<=1e6,'Invalid fitting weight.')
  const flags=(mask?1:0)|(fitPose?2:0)|(fitRotation?4:0)|(lockScale?8:0)|(lockTranslation?16:0)|(jointRotations?32:0)
  const app=await runtime(b)
  signal?.throwIfAborted()
  const cfg={positions,ids,scale,flags,strength,inputAngles}
  const retry=robustPose&&fitPose&&!inputAngles&&count>=30455
  let solved,poseRetry=null
  try{solved=await app.run(cfg)}
  catch(error){if(!retry)throw error}
  signal?.throwIfAborted()
  // An inflected arm and its extended solution can be on opposite
  // rotation branches. Retry only far outside the reference fit range.
  if(retry){
    const initial=solved&&error(positions,ids,solved.fittedPositionsCm)
    if(!initial||initial.rmsMm>14||solved.gui.slice(450).some(x=>Math.abs(x)>Math.PI)){
      let candidate
      try{candidate=await app.run({...cfg,flags:flags|64})}
      catch(error){if(!solved)throw error}
      const cost=s=>s?s.info[4+s.info[4]]:Infinity
      const alternative=candidate&&error(positions,ids,candidate.fittedPositionsCm)
      const accepted=!!candidate&&(!initial||(cost(candidate)<cost(solved)&&alternative.rmsMm<initial.rmsMm))
      poseRetry={initialRmsMm:initial?.rmsMm??null,alternativeRmsMm:alternative?.rmsMm??null,accepted}
      const elapsed=(solved?.elapsed||0)+(candidate?.elapsed||0)
      if(accepted)solved=candidate
      solved.elapsed=elapsed
      signal?.throwIfAborted()
    }
  }
  const {raw,gui,fittedPositionsCm,vertexDeltasCm,seamDeltasCm,reconstructedPositionsCm,names,info}=solved
  const prior=Array.from(b.fitter.fitter.fromRaw(raw))
  const translationCm=Float32Array.from(gui.subarray(444,447),x=>100*x)
  const restPositionsCm=deform(b,raw)
  for(let i=0;i<restPositionsCm.length;++i)
    restPositionsCm[i]=solved.scale*(restPositionsCm[i]+translationCm[i%3]+vertexDeltasCm[i]+seamDeltasCm[i])
  const fittedJointsCm=bind(b,raw,solved.scale,translationCm,restPositionsCm)
  let jointDeltasCm=targetJoints?await app.jointDeltas(fittedJointsCm,targetJoints,solved.scale):null
  const restJointsCm=fittedJointsCm.slice()
  if(jointDeltasCm)for(let i=0;i<restJointsCm.length;++i)restJointsCm[i]+=solved.scale*jointDeltasCm[i]
  let restRotations=b.jointRotation.slice()
  if(estimateJoints){
    const reference=restPositionsCm.map((v,i)=>v-solved.scale*(vertexDeltasCm[i]+seamDeltasCm[i]))
    const referenceJoints=bind(b,raw,solved.scale,translationCm,reference)
    const estimated=await app.estimate(restPositionsCm,restJointsCm,restRotations,solved.scale,reference,referenceJoints)
    restJointsCm.set(estimated.positions)
    restRotations=estimated.rotations
    if(jointDeltasCm)for(let i=0;i<jointDeltasCm.length;++i)jointDeltasCm[i]+=estimated.deltas[i]
    else jointDeltasCm=estimated.deltas
  }
  signal?.throwIfAborted()
  const pose=Object.fromEntries(names.slice(444).map((name,i)=>[name,gui[i+444]]))
  const fit=error(positions,ids,fittedPositionsCm)
  const diagnostics={
    solver:'js',poseRetry,estimateJoints:!!estimateJoints,rotationsSupplied:!!inputAngles,samples:count,keypoints:info[0],poseDrivers:info[1],keypointWeight:info[2],iterations:info[4],
    costHistory:[info[3],...info.slice(5,5+info[4])],neckSeam:!!info[10],
    rbfSolvers:info[11],twistSwingSetups:info[12],elapsedMs:solved.elapsed,
    rmsMm:fit.rmsMm,maxMm:fit.maxMm,initial:error(positions,ids,b.base),fit,
    reconstructed:error(positions,ids,reconstructedPositionsCm),neutral:error(positions,ids,restPositionsCm)
  }
  if(targetJoints)diagnostics.joints={before:error(targetJoints,null,fittedJointsCm),after:error(targetJoints,null,restJointsCm)}
  return {prior,raw,scale:solved.scale,translationCm,gui,pose,diagnostics,
    fittedPositionsCm,vertexDeltasCm,seamDeltasCm,restPositionsCm,reconstructedPositionsCm,
    fittedJointsCm,jointDeltasCm,restJointsCm,restRotations}
}
