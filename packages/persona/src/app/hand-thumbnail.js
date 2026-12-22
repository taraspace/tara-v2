import * as T from 'three'
import {applyHands} from '../extremities/hand-presets.js'
import {createHandDetail} from '../extremities/hand-detail.js'
import {syncFingerNails,disposeFingerNails} from '../extremities/finger-nails.js'
import {digitThumbnail,fitThumbnail} from './digit-thumbnail.js'

// Use a consistent dorsal view, even when fingers curl out of the plane.
// Select the region in the bind pose, then frame the edited skin and nails.
export function handThumbnailCamera(body,positions,side,mesh){
  const sign=side==='left'?1:-1,tag=sign>0?'_l':'_r'
  const joint=name=>new T.Vector3().fromArray(body.jointBase,3*body.jointNames.indexOf(name+tag)).multiplyScalar(.01)
  const wrist=joint('hand')
  const forward=joint('middle_01').lerp(joint('ring_01'),.5).sub(wrist).normalize()
  const across=joint('index_01').sub(joint('pinky_01')).normalize()
  const dorsal=new T.Vector3().crossVectors(across,forward).normalize().multiplyScalar(sign)
  const camera=new T.OrthographicCamera(-1,1,1,-1,.01,1)
  camera.position.copy(dorsal).addScaledVector(forward,.65).addScaledVector(across,.12).setLength(.5).add(wrist)
  camera.up.copy(forward).negate()
  camera.lookAt(wrist)
  camera.rotateZ(sign*.90)
  camera.updateMatrixWorld()
  const box=new T.Box3(),v=new T.Vector3()
  for(let k=0;k<body.anchor.length;k+=3){
    v.fromArray(body.anchor,k).sub(wrist)
    if(v.lengthSq()>.30**2||v.dot(forward)<-.006)continue
    box.expandByPoint(v.fromArray(positions,k).applyMatrix4(camera.matrixWorldInverse))
  }
  mesh?.updateMatrixWorld()
  mesh?.traverse(node=>{
    if(node.userData.fingerJoint==null||!node.isMesh)return
    const attr=node.geometry.attributes.position
    for(let i=0;i<attr.count;i++){
      v.fromBufferAttribute(attr,i).applyMatrix4(node.matrixWorld).applyMatrix4(camera.matrixWorldInverse)
      box.expandByPoint(v)
    }
  })
  camera.far=.04-box.min.z
  return fitThumbnail(camera,box)
}

const recipe={
  part:'hand',apply:applyHands,detail:createHandDetail,sync:syncFingerNails,dispose:disposeFingerNails,
  frame(body,positions,side,mesh,light){
    const camera=handThumbnailCamera(body,positions,side,mesh)
    // Mirror both lights with the view. A grazing fill from the fingertips
    // catches the free edges even when a saved gesture curls the nails away.
    const {key,fill}=light,sign=side==='left'?1:-1
    key.target.position.set(0,0,-.5).applyMatrix4(camera.matrixWorld)
    light.setMood('nocturne',{keyPower:177,keyWarmth:-56,fillPower:104,edgePower:11,ambientPower:24,exposure:-.23})
    key.position.set(sign*.32,.68,.67).applyQuaternion(camera.quaternion).setLength(5).add(key.target.position)
    fill.position.set(-sign*.78,-.51,.65).applyQuaternion(camera.quaternion).setLength(5).add(fill.target.position)
    return camera
  }
}
export function handThumbnail(ctx,item){return digitThumbnail(ctx,item,recipe)}
