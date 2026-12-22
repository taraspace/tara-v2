import {Quaternion,Vector3} from 'three'
import {smooth} from '../math/mesh.js'

// The direction back to the elbow in the hand frame measures actual wrist
// bend, including a base pose or animation. Ignore rigid motion of the arm.
function frame({joints,rotations},{hand,forearm,cmc,mcp,sign}){
  if(!joints||!rotations)return
  const rotation=new Quaternion().fromArray(rotations,4*hand)
  const norm=rotation.lengthSq()
  if(!Number.isFinite(norm)||norm<1e-10)return
  rotation.normalize()
  const origin=new Vector3().fromArray(joints,3*hand)
  const axis=new Vector3().fromArray(joints,3*forearm).sub(origin)
  const length=axis.length()
  if(!Number.isFinite(length)||length<1e-6)return
  const inverse=rotation.clone().conjugate()
  axis.applyQuaternion(inverse).multiplyScalar(sign/length)
  let thumb
  if(cmc>=0&&mcp>=0){
    const ray=new Vector3().fromArray(joints,3*mcp).sub(new Vector3().fromArray(joints,3*cmc))
    const span=ray.length()
    if(Number.isFinite(span)&&span>1e-6)thumb=sign*ray.applyQuaternion(inverse).z/span
  }
  return {origin,rotation,inverse,axis,length,thumb}
}

const bell=(x,y,a,b,w,h)=>Math.exp(-.5*(((x-a)/w)**2+((y-b)/h)**2))

// Cache material points in a mirrored wrist frame. X runs toward the
// fingers, Y toward the palm and Z toward the little finger. Scale the
// support patch and its displacement together with the fitted forearm.
function patch(positions,{origin,inverse,length},sign){
  const scale=.105*length,span=4*scale
  const v=new Vector3(),outer=[],thenar=[]
  for(let k=0;k<positions.length;k+=3){
    v.fromArray(positions,k).sub(origin)
    if(Math.abs(v.x)>span||Math.abs(v.y)>span||Math.abs(v.z)>span)continue
    const {x,y,z}=v.applyQuaternion(inverse).multiplyScalar(sign/scale)
    if(z<-.20){
      // Follow the oblique first metacarpal. Tuck its proximal pad toward
      // the palm, fading before the thumb hinge and across the palm.
      const band=Math.exp(-.5*((y-.54*x+.22)/.46)**2)
      const mask=smooth(-.30,1.02,x)*smooth(2.67,1.90,x)*
        smooth(-.49,1.63,-z-.78*x)*band*smooth(-.20,-.65,z)
      const weight=mask*scale*sign
      if(weight)thenar.push(k,.08*weight,.13*weight,.135*weight)
      continue
    }
    const mask=smooth(.31,.90,z)*smooth(1.95,1.55,z)*smooth(1.08,.63,Math.abs(y))*
      smooth(2.16,1.78,x)*smooth(-2.9,-2.15,x)
    if(!mask)continue
    // Retain the ulnar head and let soft tissue spread into the shaft,
    // the palmar pad and the heel of the hand instead of raising a ridge.
    const head=bell(x,y,-.02,-.37,.35,.36)
    const shaft=bell(x,y,-.56,-.57,.53,.46)
    const pad=bell(x,y,-.23,.28,.46,.38)
    const heel=bell(x,y,.72,-.13,.55,.40)
    const weight=mask*scale*sign
    outer.push(k,weight*(.10*head-.06*shaft-.10*pad+.08*heel),
      weight*(.10*shaft+.035*pad-.07*heel),
      weight*(.135*head-.05*shaft+.045*pad-.055*heel))
  }
  return {outer,thenar}
}

export function createWristRelief({jointNames}){
  const sides=['left','right'].map((side,i)=>{
    const tag=i?'_r':'_l'
    return {side,sign:i?-1:1,hand:jointNames.indexOf('hand'+tag),
      cmc:jointNames.indexOf('thumb_01'+tag),mcp:jointNames.indexOf('thumb_02'+tag),
      forearm:jointNames.indexOf('lowerarm'+tag),cache:new WeakMap()}
  }).filter(({hand,forearm})=>hand>=0&&forearm>=0)
  const delta=new Vector3()
  function apply(p,points,rotation,gain){
    if(!gain)return
    for(let i=0;i<points.length;i+=4){
      const k=points[i]
      delta.fromArray(points,i+1).applyQuaternion(rotation).multiplyScalar(gain)
      p[k]+=delta.x;p[k+1]+=delta.y;p[k+2]+=delta.z
    }
  }
  return function relieve(out,values,rest){
    const p=out?.positions
    if(!values||!p?.length||p.length!==rest?.positions?.length||p===rest.positions)return out
    if(p.buffer&&p.buffer===rest.positions.buffer)return out
    for(const site of sides){
      const amount=values[site.side]?.wristSupport??values.wristSupport
      if(!Number.isFinite(amount)||amount<=0)continue
      const base=frame(rest,site),posed=frame(out,site)
      if(!base||!posed)continue
      // Extension compresses the outer wrist with ulnar deviation. The
      // opposing pad only needs support when the thumb draws inward.
      const bend=smooth(.21,.425,base.axis.y-posed.axis.y)
      const tilt=smooth(.225,.43,posed.axis.z-base.axis.z)
      const tuck=base.thumb==null||posed.thumb==null?0:smooth(.135,.235,posed.thumb-base.thumb)
      const gain=bend*Math.min(100,amount)*.01
      if(!gain||(!tilt&&!tuck))continue
      let points=site.cache.get(rest)
      if(!points){
        points=patch(rest.positions,base,site.sign)
        site.cache.set(rest,points)
      }
      apply(p,points.outer,posed.rotation,gain*tilt)
      apply(p,points.thenar,posed.rotation,gain*tuck)
    }
    return out
  }
}
