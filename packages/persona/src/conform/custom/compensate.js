// Humanoit extension. The reference writer cancels linearized joint groups
// against the *original* activation vector. OpenRigLogic projects shifted
// targets again and multiplies normalized quaternion interpolants at run
// time. Evaluate the shifted basis first, then minimize this actual product.
import {Euler,Matrix3,Quaternion,Vector3} from 'three'
import {assembly} from '../../dna/archive.js'
import {readPosedBehavior} from '../../dna/posed-rig.js'
import {createCorrectives} from '../../posing/correctives.js'
import {requireDNA} from '../../dna/format.js'

export async function restWeights(layers){
  const parsed=readPosedBehavior(layers,await assembly())
  const neutral=createCorrectives(parsed)
  const q=Array.from({length:342},()=>new Quaternion())
  neutral.evaluate(new Float64Array(342*9),q)
  return neutral.weights
}

const rad=Math.PI/180
function residual(columns,shift){
  const output=new Quaternion(),raw=new Quaternion(),partial=new Quaternion(),angles=new Euler()
  for(const {angles:[x,y,z],weight:w} of columns){
    if(!w)continue
    raw.setFromEuler(angles.set(x+shift.x,y+shift.y,z+shift.z,'ZYX'))
    partial.set(w*raw.x,w*raw.y,w*raw.z,w*raw.w+(raw.w<0?w-1:1-w)).normalize()
    output.premultiply(partial)
  }
  // Local rotation vector at the shortest arc to identity.
  const sign=output.w<0?-1:1
  return new Vector3(output.x,output.y,output.z).multiplyScalar(2*sign)
}

// Three variables per corrective joint keep inter-sample angular offsets
// intact. A safeguarded Newton step handles the coupled XYZ rows. Restrict
// the step when the normalized blend approaches a hemisphere boundary.
function solve(columns){
  const shift=new Vector3(),h=1e-5
  let error=residual(columns,shift)
  for(let i=0;i<8&&error.lengthSq()>1e-21;i++){
    const j=new Matrix3()
    for(let k=0;k<3;k++){
      const plus=shift.clone(),minus=shift.clone()
      plus.setComponent(k,shift.getComponent(k)+h)
      minus.setComponent(k,shift.getComponent(k)-h)
      const slope=residual(columns,plus).sub(residual(columns,minus)).multiplyScalar(.5/h)
      slope.toArray(j.elements,3*k)
    }
    if(Math.abs(j.determinant())<1e-15)break
    const step=error.clone().applyMatrix3(j.invert()).clampLength(0,.3)
    let accepted=false
    for(let k=0;k<8;k++){
      const next=shift.clone().sub(step),candidate=residual(columns,next)
      if(candidate.lengthSq()<error.lengthSq()){
        shift.copy(next)
        error=candidate
        accepted=true
        break
      }
      step.multiplyScalar(.5)
    }
    if(!accepted)break
  }
  return shift
}

export function centerRotations(view,start,rows,inputs,weights){
  if(!weights.some(x=>x>0))return
  for(const id of rows){
    if(id%9!==3)continue
    const offsets=[id,id+1,id+2].map(k=>start+4*inputs.length*rows.indexOf(k))
    requireDNA(offsets.every(v=>v>=start),'A corrective joint is missing an angular axis.')
    const columns=inputs.map((input,i)=>({input,weight:weights[i],index:i,
      angles:offsets.map(o=>view.getFloat32(o+4*i)*rad)})).sort((a,b)=>a.input-b.input)
    const delta=solve(columns)
    requireDNA(Number.isFinite(delta.lengthSq()),'Unstable posed neutral correction.')
    for(const {angles,index} of columns)
      for(let k=0;k<3;k++)view.setFloat32(offsets[k]+4*index,(angles[k]+delta.getComponent(k))/rad)
  }
}
