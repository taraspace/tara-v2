import {Box3,Matrix4,Triangle} from 'three'
import {MeshBVH} from 'three-mesh-bvh'

// Plates are rigid in their local frames. Indirect trees leave face order,
// cuticle groups and export buffers untouched when the nail moves.
const trees=new WeakMap()
function tree(geometry){
  if(!trees.has(geometry))trees.set(geometry,new MeshBVH(geometry,{indirect:true,setBoundingBox:false}))
  return trees.get(geometry)
}

// Skin positions and plate matrices must both be in body mesh coordinates.
// A missing layer is distinct from a successful check with no intersections.
export function fingerNailOverlaps(body,positions,group){
  if(!group?.visible)return null
  const bounds=new Box3()
  const nails=group.children.filter(p=>p.visible&&p.userData.fingerJoint).map(plate=>{
    const {geometry,matrix,userData:{fingerJoint:name}}=plate
    const box=new Box3().setFromBufferAttribute(geometry.attributes.position).applyMatrix4(matrix)
    bounds.union(box)
    return {name,box,geometry,matrix,inverse:matrix.clone().invert(),hit:false}
  })
  if(!nails.length)return null
  const relative=new Matrix4()
  for(const [i,a] of nails.entries())for(let j=i+1;j<nails.length;j++){
    const b=nails[j]
    if(!a.box.intersectsBox(b.box)||a.hit&&b.hit)continue
    relative.multiplyMatrices(a.inverse,b.matrix)
    if(tree(a.geometry).bvhcast(tree(b.geometry),relative,{
      intersectsTriangles:(p,q)=>p.intersectsTriangle(q,undefined,true)
    }))a.hit=b.hit=true
  }

  // The plate intentionally enters its own cuticle. Skip skin faces attached
  // to any phalanx of that finger, keeping the palm and other digits testable.
  const {triangles:faces,jointNames,offsets,jointIds}=body
  const owner=jointNames.map(name=>name.replace(/_0[123](?:_bulge)?_([lr])$/,'_03_$1'))
  const finger=i=>owner[jointIds[offsets[i]]]
  const face=new Triangle(),box=new Box3(),local=new Triangle(),localBox=new Box3()
  const query={
    intersectsBounds:b=>localBox.intersectsBox(b),
    intersectsTriangle:t=>t.intersectsTriangle(local,undefined,true)
  }
  for(let i=0;i<faces.length;i+=3){
    const a=faces[i],b=faces[i+1],c=faces[i+2]
    face.a.fromArray(positions,3*a)
    face.b.fromArray(positions,3*b)
    face.c.fromArray(positions,3*c)
    box.makeEmpty().expandByPoint(face.a).expandByPoint(face.b).expandByPoint(face.c)
    if(!bounds.intersectsBox(box))continue
    for(const n of nails){
      if(n.hit||!n.box.intersectsBox(box))continue
      if(finger(a)===n.name||finger(b)===n.name||finger(c)===n.name)continue
      local.a.copy(face.a).applyMatrix4(n.inverse)
      local.b.copy(face.b).applyMatrix4(n.inverse)
      local.c.copy(face.c).applyMatrix4(n.inverse)
      localBox.makeEmpty().expandByPoint(local.a).expandByPoint(local.b).expandByPoint(local.c)
      if(tree(n.geometry).shapecast(query))n.hit=true
    }
  }
  return nails.filter(n=>n.hit).map(n=>n.name)
}
