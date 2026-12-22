import {BufferAttribute,BufferGeometry,Triangle,Vector3} from 'three'
import {MeshBVH} from 'three-mesh-bvh'
import {digitControls} from '../extremities/controls.js'
import {poseDrag} from './ik.js'

const point=(positions,i)=>new Vector3().fromArray(positions,i*3)
const digitKeys=digitControls.filter(c=>c.kind==='pose').map(c=>c.id)
const keys=['pose','amount','angles','translations','correctives','poseGround','fittedArms']

function copy(source,target,keys){
  for(const key of keys){
    if(source&&Object.hasOwn(source,key))target[key]=structuredClone(source[key])
    else delete target[key]
  }
}

// Do not copy fitted limbs, rest offsets, face, proportions or digit shape.
// A missing key is significant: a zero toe curl can be an explicit override.
export function copyPosture(source,target){
  copy(source,target,keys)
  target.digits={...target.digits}
  copy(source.digits,target.digits,digitKeys)
  for(const side of ['left','right']){
    const digits=target.digits[side]={...target.digits[side]}
    copy(source.digits?.[side],digits,digitKeys)
  }
  return target
}

function closestHand(body,model,side,within){
  const {positions,skin}=model,tri=body.triangles
  const tags=body.jointNames.map(name=>{
    if(name.endsWith('_'+side)&&/^(hand|index|middle|ring|pinky|thumb)_/.test(name))return 1
    if(name==='pelvis'||/^(spine|thigh|clavicle)_/.test(name))return 2
    return 0
  })
  const tag=i=>tags[skin.jointIds[skin.offsets[i]]]
  const faces=[]
  for(let j=0;j<tri.length;j+=3){
    if(tag(tri[j])===2&&tag(tri[j+1])===2&&tag(tri[j+2])===2)faces.push(tri[j],tri[j+1],tri[j+2])
  }
  if(!faces.length)return
  const patch=new BufferGeometry()
  patch.setAttribute('position',new BufferAttribute(positions,3))
  patch.setIndex(faces)
  const tree=new MeshBVH(patch),hit={},p=new Vector3()
  let best
  for(let i=0;i<positions.length/3;i++){
    if(tag(i)!==1)continue
    p.fromArray(positions,3*i)
    if(!tree.closestPointToPoint(p,hit,0,within)||hit.distance>within)continue
    const index=hit.faceIndex*3
    const vertices=Array.from(patch.index.array.slice(index,index+3))
    const face=new Triangle(...vertices.map(k=>point(positions,k)))
    if(face.getArea()<1e-12)continue
    within=hit.distance
    const weights=face.getBarycoord(hit.point,new Vector3()).toArray()
    const height=p.sub(hit.point).dot(face.getNormal(new Vector3()))
    best={id:'hand_'+side,i,vertices,weights,height}
    if(within<1e-7)break
  }
  return best
}

function sole(body,model,side,within){
  const {positions,skin}=model
  const foot=body.jointNames.map(n=>n.endsWith('_'+side)&&/toe|^ball_|^foot_/.test(n))
  const sole=[]
  for(let i=0;i<positions.length/3;i++)if(foot[skin.jointIds[skin.offsets[i]]])sole.push(i)
  const height=lowest(positions,sole)
  if(Math.abs(height)<=within)return {id:'foot_'+side,sole,height}
}
function lowest(positions,sole){
  let y=Infinity
  for(const i of sole)y=Math.min(y,positions[3*i+1])
  return y
}

// Keep material coordinates rather than the source character's geometry.
// The same point travels with the receiving torso or thigh.
export function capturePosture(body,model,s,within=.008){
  if(s.poseOffsets||!model.skin)return
  const controls=copyPosture(s,{digits:{}})
  const anchors=['l','r'].flatMap(side=>[
    closestHand(body,model,side,within),sole(body,model,side,within)
  ]).filter(Boolean)
  return {controls,anchors,count:model.positions.length}
}

export function contactDelta({positions},anchor){
  const {i,sole,vertices,weights,height}=anchor
  if(sole)return new Vector3(0,height-lowest(positions,sole),0)
  const points=vertices.map(v=>point(positions,v))
  const target=new Triangle(...points).getNormal(new Vector3()).multiplyScalar(height)
  for(let k=0;k<3;k++)target.addScaledVector(points[k],weights[k])
  return target.sub(point(positions,i))
}

export function fitPosture(body,state,clip,evaluate){
  let s=copyPosture(clip.controls,{...state}),best=Infinity
  let result
  for(let pass=0;pass<5;pass++){
    const model=evaluate(s)
    if(model.positions.length!==clip.count)throw Error('This pose needs the same body topology.')
    const changes=clip.anchors.map(anchor=>contactDelta(model,anchor))
    const residual=Math.hypot(...changes.map(d=>d.length()))
    if(residual>=best)break
    best=residual
    result={state:s,residual}
    if(best<.0001)break
    const next={...s,angles:{...s.angles}}
    clip.anchors.forEach(({id},i)=>{
      if(changes[i].length()<.00005)return
      poseDrag({s:next,model,body},id,null,{mirror:false,fixed:true})(next,changes[i])
    })
    s=next
  }
  return result
}
