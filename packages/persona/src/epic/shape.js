import {predict,predictSurface} from '../character/student.js'
import {morph} from '../character/morph.js'
import {updateHelpers} from './bind.js'
import {normals,extent} from '../math/mesh.js'
import {tapeSamples,readMeasures} from './tapes.js'
import {makeFitter} from './solve.js'

// Evaluate the sparse identity basis in its native centimetres. Joint-only
// components have already been propagated through the full skin during packing.
export function deform(data,raw,out=new Float32Array(data.base.length)){
  if(data.student)return predictSurface(data,raw,out)
  const {base,basis,basisOffsets,basisIds}=data
  return morph(base,basisOffsets,basisIds,basis,raw,out)
}

function estimateJoints(data,p,raw) {
  const {jointBase,jointBasis,shapeCount}=data
  const joints=new Float32Array(jointBase.length)
  if(data.jointPredictor){
    const input=raw.subarray?raw.subarray(shapeCount):raw.slice(shapeCount)
    joints.set(predict(data.jointPredictor,input,new Float64Array(joints.length)))
  }else for(let i=0,q=0;i<joints.length;i++){
    let v=jointBase[i]
    for(let j=shapeCount;j<raw.length;j++)v+=jointBasis[q++]*raw[j]
    joints[i]=v
  }
  updateHelpers(data,p,joints)
  return joints
}

function metric(p,floor,start=0){
  for(let k=start;k<p.length;k+=3){
    p[k]*=.01;p[k+1]=(p[k+1]-floor)*.01;p[k+2]*=.01
  }
}
export function createShape(data) {
  const ref=tapeSamples(data,data.base,normals(data.base,data.triangles))
  const fitter=makeFitter(data,ref)
  const neutral=readMeasures(data,ref,data.base,new Float64Array(data.rawNames.length))
  function evaluate(solved,options={}) {
    const {x,raw}=solved
    const positions=deform(data,raw)
    const joints=estimateJoints(data,positions,raw)
    const floor=positions[3*data.contours[0].vertex[0]+1]
    for(let k=1;k<positions.length;k+=3)positions[k]-=floor
    const n=normals(positions,data.triangles)
    const samples=solved.samples||tapeSamples(data,positions,n)
    const values=solved.values||readMeasures(data,samples,positions,raw)
    const [bottom,top]=extent(positions)
    metric(positions,0)
    metric(joints,floor,3)
    return {positions,joints,rotations:data.jointRotation,globals:new Float32Array(fitter.globalFor(raw)),
      x,raw,normals:n,samples,values,stature:top-bottom}
  }
  function fit(targets,options={}) {
    const initial=fitter.solve(targets,options)
    let m=evaluate(initial)
    for(let i=0;i<(options.refine||0);i++){
      const next=fitter.solve(targets,{...options,samples:m.samples,initial:m.x})
      m=evaluate(next)
    }
    return m
  }
  return {fit,evaluate,neutral,fitter,ref}
}
