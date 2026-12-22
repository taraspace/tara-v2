import {fitTemplate} from './fit.js'
import {writeDNA} from '../epic/package-writer.js'
import {readIdentity} from '../epic/identity-files.js'
import {project,faceSettings} from '../app/models.js'

export function rigFromFile(b,mesh){
  const map=mesh?.joints
  if(!map?.size||!b.jointNames.every(id=>map.has(id)))return null
  const jointsCm=new Float32Array(342*3),rotations=new Float32Array(342*4)
  for(const [i,id] of b.jointNames.entries()){
    const {position,rotation}=map.get(id)
    if(!position?.every(Number.isFinite)||!rotation?.every(Number.isFinite))throw Error('Invalid joint transform on '+id)
    jointsCm.set(position.map(x=>100*x),3*i)
    rotations.set(rotation,4*i)
  }
  return {jointsCm,rotations}
}
export function grounded(fit,b,fitPose){
  const positions=Float32Array.from(fit.restPositionsCm,x=>x*.01)
  const joints=Float32Array.from(fit.restJointsCm,x=>x*.01)
  if(fitPose){
    const height=positions[3*b.contours[0].vertex[0]+1]
    for(let i=1;i<positions.length;i+=3)positions[i]-=height
    for(let i=4;i<joints.length;i+=3)joints[i]-=height
  }
  return {positions,joints}
}
export async function conformBody(b,part,options={}){
  const {fitPose=false,joints='fit'}=options
  const estimateJoints=!!options.estimateJoints&&joints==='fit'
  const rig=rigFromFile(b,part.mesh)
  if(joints==='import'&&(!rig||fitPose))throw Error('Import joints requires a neutral GLB with the matching 342-joint rig.')
  const state=await fitTemplate(b,part.positions,{ids:part.ids,fitPose,estimateJoints,signal:options.signal,
    jointRotations:fitPose&&options.useRotations&&rig?rig.rotations:null,
    jointsCm:joints==='import'?rig.jointsCm:null})
  if(!(state.scale>.05&&state.scale<10)||!state.restPositionsCm.every(Number.isFinite))throw Error('The fit failed. Check the mesh units and choose the correct pose.')
  const {positions,joints:centres}=grounded(state,b,fitPose)
  if(joints==='import')centres.set(rig.jointsCm.map(x=>x*.01))
  return {...state,positions,centres,rotations:joints==='import'?rig.rotations:estimateJoints?state.restRotations:null,variant:part.slot}
}
// Build a new, reversible calibrated identity. Retain the original geometry
// in native DNA and use the fit vector as the baseline for future edits.
export async function bakeBody(b,fit,name,current,options={}){
  const state=project('neutral')
  state.name=name;state.pose='a';state.parametric=true
  state.prior=fit.prior;state.sourceRaw=Array.from(fit.raw);state.scale=fit.scale
  state.head=fit.variant==='combined'?structuredClone(options.head||faceSettings()):faceSettings()
  const rest=b.evaluate({},'a',{prior:state.prior,sourceRaw:state.sourceRaw,reference:true})
  const keepMesh=options.replaceMesh===false,keepJoints=options.joints==='keep'
  const frame={...rest,
    restPositions:keepMesh?current.restPositions:fit.positions,
    restJoints:keepJoints?current.restJoints:fit.centres,
    restRotations:keepJoints?current.restRotations:(fit.rotations??rest.restRotations)}
  const variant=keepMesh?'combined':fit.variant
  if(keepMesh)state.head=structuredClone(options.head||faceSettings())
  if(import.meta.env?.HUMANOIT_PROFILE_ONLY){
    const {encodeBody}=await import('../state/body.js')
    const {writeBodyState}=await import('../state/binary.js')
    const bytes=writeBodyState(encodeBody(b,{...frame,raw:fit.raw},{scale:fit.scale}))
    const format='creator-body'
    const file=await readIdentity(b,'body',bytes,{format,name})
    state.prior=Array.from(file.prior)
    state.sourceRaw=Array.from(file.raw)
    return {state,bytes,name,file,format}
  }
  const bytes=await writeDNA(b,variant,frame,state)
  const file=await readIdentity(b,'body',bytes)
  if(!file.state)throw Error('The fitted control vector could not be saved. Check the pose or surface scale.')
  return {state:file.state,bytes,name,file}
}
