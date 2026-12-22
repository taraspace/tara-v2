import * as T from 'three'
import {applyFeet} from '../extremities/foot-presets.js'
import {createFootDetail} from '../extremities/foot-detail.js'
import {syncToePlates,disposeToePlates} from '../extremities/toe-plates.js'
import {digitThumbnail,fitThumbnail} from './digit-thumbnail.js'

// Frame the posed forefoot on a consistent diagonal. Select the reference
// region before deformation so longer or curled tips still affect the crop.
export function footThumbnailCamera(anchor,positions,side){
  const direction=side==='left'?1:-1
  const camera=new T.OrthographicCamera(-1,1,1,-1,.01,1)
  camera.position.set(direction*.18,1.24,.72).setLength(.5)
  camera.lookAt(0,0,0)
  camera.rotateZ(-direction*.96)
  camera.updateMatrixWorld()
  const box=new T.Box3(),v=new T.Vector3()
  for(let k=0;k<anchor.length;k+=3){
    if(anchor[k]*direction<0||anchor[k+1]>.075||anchor[k+2]<.070)continue
    box.expandByPoint(v.fromArray(positions,k).applyMatrix4(camera.matrixWorldInverse))
  }
  return fitThumbnail(camera,box)
}

const recipe={
  part:'foot',apply:applyFeet,detail:createFootDetail,sync:syncToePlates,dispose:disposeToePlates,
  frame(body,positions,side,mesh,light){
    const direction=side==='left'?1:-1
    light.key.target.position.set(direction*.13,0,.12)
    light.setMood('nocturne',{lightAngle:direction*99+37,keyPower:148,fillPower:49,edgePower:33,ambientPower:43,keyElevation:24,exposure:-.26})
    return footThumbnailCamera(body.anchor,positions,side)
  }
}
export function footThumbnail(ctx,item){return digitThumbnail(ctx,item,recipe)}
