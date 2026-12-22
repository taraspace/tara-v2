import {attachDetail} from './detail.js'
import {activationMasks,twistJoints} from './anatomy.js'
import {attachPortrait} from './portrait.js'
import {measurementPlan} from './measurement-plan.js'
import {readArray} from './arrays.js'
import {bindStudent} from './student.js'
import {checkRig,composeFaceBind} from './bind.js'
import {exportSurface} from './export-surface.js'

// No archive reader, package service or network access. All inputs are
// supplied by the caller and all typed arrays are bounds checked.
export function isolatedModel(spec,calibration,weights){
  const array=ref=>readArray(calibration,ref)
  const shape=spec.body,face=spec.face
  const {vertexCount,rawNames,jointNames,shapeCount,globalCount,surface,dependent}=shape
  const body={vertexCount,rawNames,jointNames,shapeCount,globalCount,surface,dependent,
    originRaw:array(spec.geometry.identity),originMesh:array(spec.geometry.bind),
    originJoints:array(spec.geometry.bindJoints),
    unfitMesh:array(shape.unfitMesh),unfitJoints:array(shape.unfitJoints)}
  const head={jointNames:face.jointNames,patches:face.patches.map(({id,modes,points,gain})=>{
    return {id,modes,ids:array(points),weights:array(gain)}
  })}
  for(const patch of head.patches){
    if(patch.ids.length!==patch.weights.length||!patch.weights.every(Number.isFinite))throw Error('Invalid region')
    head[patch.id+'Ids']=patch.ids
  }
  for(const [id,model] of [['body',body],['face',head]]){
    const {parameters,student,layerBytes}=spec[id]
    const bytes=weights[id]
    if(!Number.isSafeInteger(layerBytes)||layerBytes<1||layerBytes>=bytes.length)throw Error('Invalid layer length')
    for(const [name,ref] of Object.entries(parameters)){
      if(name in model)throw Error('Duplicate parameter')
      model[name]=readArray(bytes,ref)
    }
    checkRig({id,parameters,student,layerBytes},model)
    if(id==='face')composeFaceBind(model)
    bindStudent(id,model,bytes.subarray(0,layerBytes),student,readArray)
  }
  for(const [index,p] of head.patches.entries()){
    const origin=[0,0,0]
    if(p.ids.some(v=>v%3||v>=head.mean.length))throw Error('Invalid region address')
    for(const v of p.ids)for(let k=0;k<3;k++)origin[k]+=head.mean[v+k]/p.ids.length
    p.ids=Uint32Array.from(p.ids,v=>v/3)
    Object.assign(p,{index,origin,pca:head[p.id+'Pca']})
    head[p.id+'Ids']=p.ids
    head[p.id+'Weights']=p.weights
  }
  const {headCount,contours}=shape
  if(!Number.isInteger(headCount)||headCount<1||!Array.isArray(contours)||contours.length!==30)
    throw Error('Incomplete calibration')
  for(const c of contours){
    if(!c.name||!Number.isFinite(c.minInputValue)||!Number.isFinite(c.maxInputValue)||
       (c.type==='Semantic'?c.weights?.length!==rawNames.length||!c.weights.every(Number.isFinite):
        !c.vertex?.length||c.vertex.some(v=>!Number.isInteger(v)||v<0||v>=vertexCount)))
      throw Error('Invalid measurement')
  }
  body.keypoints=spec.scan?.customKeypoints?.map(({label:name,index})=>({name,index}))
  body.contours=contours
  body.hierarchy=measurementPlan(contours)
  const topology=exportSurface(array(spec.geometry.triangles),vertexCount,headCount)
  Object.assign(body,topology)
  Object.assign(body,activationMasks(body))
  attachPortrait(head,spec.portrait)
  attachDetail(head,body,spec.detail,weights.detail)
  const motion={pose:motionNetwork('pose',spec,calibration,weights.pose),
    skinning:motionNetwork('skinning',spec,calibration,weights.skinning)}
  body.poseSkin=motion.skinning
  if(spec.athletic){
    const {raw,v,j,scale,floor}=spec.athletic
    const read=(span,count)=>{
      const values=array(span)
      if(!(values instanceof Float32Array)||values.length!==count||!values.every(Number.isFinite))
        throw Error('Invalid athletic blend endpoint.')
      return values
    }
    if(!Number.isFinite(scale)||scale<=0||typeof floor!=='boolean')throw Error('Invalid athletic blend calibration.')
    body.athletic={raw:read(raw,rawNames.length),v:read(v,3*vertexCount),j:read(j,3*jointNames.length),
      seam:new Float32Array(),scale,floor}
  }
  if(spec.neckResponse){
    if(spec.neckResponse.length!==35||!spec.neckResponse.every(Number.isFinite))throw Error('Invalid neck response.')
    body.neckResponse=spec.neckResponse
  }
  body.markerLocations=spec.markerLocations
  if(spec.definition){
    const field=array(spec.definition)
    if(!(field instanceof Float32Array)||field.length!==vertexCount||!field.every(Number.isFinite))
      throw Error('Invalid muscle definition field')
    body.definitionField=field
  }
  return {body,head,...motion,scan:spec.scan}
}

export function motionNetwork(id,spec,calibration,bytes){
  const {jointNames,vertexCount}=spec.body
  const array=ref=>readArray(calibration,ref)
  const {starts,inputs,student}=spec[id]
  const offsets=array(starts),ids=array(inputs),pose=id==='pose'
  if(offsets.length!==(pose?9*jointNames.length:vertexCount)+1||offsets[0]!==0||
     offsets.at(-1)!==ids.length||offsets.some((v,i)=>i&&v<offsets[i-1])||
     ids.some(i=>i>=(pose?215:jointNames.length)))throw Error('Invalid motion dimensions')
  const data=pose?{count:ids.length,columns:ids,rows:new Uint16Array(ids.length)}:
    {offsets,jointIds:ids}
  if(pose)for(let i=1;i<offsets.length;i++)data.rows.fill(i-1,offsets[i-1],offsets[i])
  bindStudent(id,data,bytes,student,readArray)
  if(pose)Object.assign(data,{drivers:spec.drivers,twists:twistJoints(jointNames)})
  return data
}
