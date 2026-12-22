import {Matrix4,Vector3} from 'three'

// Remap a fitted eye accessory from the original head into the illustrated
// one. Both frames are in head heights. Preserve the original size and
// offset adjustments relative to the nasal bridge, temples and ear tops.
export function eyeMount(positions,rig){
  const inverse=rig.restMatrix.clone().invert()
  const point=i=>new Vector3().fromArray(positions,3*i).applyMatrix4(inverse)
  const bridge=point(2935),ear=point(8143).lerp(point(14121),.5)
  const cheek=point(9921).distanceTo(point(15919))
  if(!(cheek>0))return
  // The illustrated shell spans .71 head heights at the eyes. Its upper
  // ear root is at .46. Tilt about the bridge, leaving lens depth intact.
  const size=.71/cheek,seat=rig.eyeSeat
  const pitch=Math.atan2(.46-seat.y,seat.z-ear.z)-Math.atan2(size*(ear.y-bridge.y),bridge.z-ear.z)
  return new Matrix4().makeRotationX(pitch).scale(new Vector3(size,size,1))
    .setPosition(seat).multiply(new Matrix4().makeTranslation(-bridge.x,-bridge.y,-bridge.z))
}

// The mesh already carries the posed source fit. Apply only the difference
// in head space for this draw. Do not move the garment's vertices, local
// transform, contact surfaces, picking geometry or export.
export function eyeAccessories(rig){
  const transform=new Matrix4(),inverse=new Matrix4(),saved=[]
  let previous,mount
  function restore(){
    while(saved.length){
      const {mesh,world}=saved.pop()
      mesh.matrixWorld=world
    }
  }
  return (meshes,rest)=>{
    if(!meshes.length)return
    if(previous!==rest){
      mount=eyeMount(rest,rig)
      previous=rest
    }
    if(!mount)return
    const basis=rig.group.matrixWorld
    transform.copy(basis).multiply(mount).multiply(inverse.copy(basis).invert())
    for(const mesh of meshes){
      saved.push({mesh,world:mesh.matrixWorld})
      mesh.matrixWorld=new Matrix4().multiplyMatrices(transform,mesh.matrixWorld)
    }
    return restore
  }
}
