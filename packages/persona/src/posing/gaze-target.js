import {Box3,Vector3} from 'three'
import {headFrame} from '../head/projection.js'

export function gazeChanged(before,after){
  if(before.expression?.lookX!==after.expression?.lookX||before.expression?.lookY!==after.expression?.lookY)return true
  const keys=new Set([...Object.keys(before.rawExpression??{}),...Object.keys(after.rawExpression??{})])
  for(const key of keys){
    if(/^(CTRL_expressions\.)?eyeLook(Up|Down|Left|Right)[LR]$/.test(key)&&
      before.rawExpression?.[key]!==after.rawExpression?.[key])return true
  }
  return false
}

// Same space as the portrait attachments: the eyes are detached and
// follow the welded cheeks, brow and nose, not the viewport camera.
function frame(points){
  const middle=new Vector3().fromArray(points,3*9958).lerp(new Vector3().fromArray(points,3*15954),.5)
  return headFrame(points).setPosition(middle)
}
export function gazeFrame({head,positions}){
  if(!head?.eyeLeft?.length||!head.eyeRight?.length)return null
  const world=frame(positions).multiply(frame(head.anchor).invert())
  const centre=eye=>new Box3().setFromArray(eye).getCenter(new Vector3())
  const origin=centre(head.eyeLeft).lerp(centre(head.eyeRight),.5).applyMatrix4(world)
  return world.setPosition(origin)
}

// One shared direction, not binocular convergence. Approximate full
// travel of the native look controls, in degrees; positive X on the
// pad is the character's right (negative local X).
export function gazeAt(eyes,point){
  if(!eyes)return null
  const {x,y,z}=point.clone().applyMatrix4(eyes.clone().invert())
  if(!Number.isFinite(x+y+z)||z<=1e-6)return null
  const yaw=Math.atan2(-x,z)*180/Math.PI
  const pitch=Math.atan2(y,Math.hypot(x,z))*180/Math.PI
  const u=yaw/40,v=pitch/(pitch<0?40:30)
  const clamp=n=>Math.max(-1,Math.min(1,n))
  return {x:clamp(u),y:clamp(v),limited:Math.abs(u)>1||Math.abs(v)>1}
}
