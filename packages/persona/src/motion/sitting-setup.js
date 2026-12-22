import {sourceFootDetail} from '../extremities/foot-detail.js'
import plates from './sitting-polish.json' with {type:'json'}

export function setupSitting(s){
  const {digits,...polish}=plates
  Object.assign(s.look,polish,{footDetail:structuredClone(sourceFootDetail),shade:'studio'})
  for(const side of ['left','right']){
    s.digits[side]??={}
    Object.assign(s.digits[side],digits,{padCompression:80,plantarFolds:85})
  }
  Object.assign(s,{pose:'sitting',angles:{},translations:{},amount:100,poseOffsets:null,correctives:true})
  delete s.poseGround
  delete s.fittedArms
  delete s.keepRootHeight
  delete s.footContact
}

export function sittingView(camera,scale=1){
  const distance=scale*.795/Math.tan((camera?.fov||20)*Math.PI/360)
  return {position:[.359*distance,.635*scale+.09*distance,.16*scale+.929*distance],
    target:[0,.635*scale,.16*scale],crop:'full',side:'both'}
}
