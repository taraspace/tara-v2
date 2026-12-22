import {BufferAttribute,BufferGeometry,Matrix4,Triangle,Vector3} from 'three'
import {MeshBVH} from 'three-mesh-bvh'

// Posed skin in metres. Keep only faces wholly inside a region: triangles
// across a joint seam are not evidence that two separate surfaces touch.
function region(name){
  const side=name.slice(-2)
  if(/toe|^foot|^ball/.test(name))return 'foot'+side
  if(/^(hand|thumb|index|middle|ring|pinky|wrist)_/.test(name))return 'hand'+side
  if(/^lowerarm/.test(name))return 'forearm'+side
  if(/^thigh/.test(name))return 'thigh'+side
  if(/^(spine|pelvis|clavicle)/.test(name))return 'torso'
}

export function contactPatch(body,model,key){
  const {offsets,jointIds}=model.skin
  const tags=body.jointNames.map(region)
  const indices=new Int32Array(model.positions.length/3).fill(-1)
  const points=[],faces=[],tri=body.triangles
  for(let i=0;i<indices.length;i++){
    if(tags[jointIds[offsets[i]]]!==key)continue
    indices[i]=points.length/3
    points.push(model.positions[i*3],model.positions[i*3+1],model.positions[i*3+2])
  }
  for(let i=0;i<tri.length;i+=3){
    const a=indices[tri[i]],b=indices[tri[i+1]],c=indices[tri[i+2]]
    if(a>=0&&b>=0&&c>=0)faces.push(a,b,c)
  }
  if(!faces.length)return null
  const geometry=new BufferGeometry()
  geometry.setAttribute('position',new BufferAttribute(new Float32Array(points),3))
  geometry.setIndex(faces)
  return geometry
}

function tree(mesh){
  // BVH construction may reorder indices. Always work on a private copy.
  const copy=mesh.clone()
  copy.boundsTree=new MeshBVH(copy)
  return copy
}

// Only estimate local depth once triangle contact has been established.
// A nearest point on an open boundary can lie behind the plane of the
// triangle, but that alone does not put it under the surface.
function separation(source,target,crossed,best){
  const {position}=source.attributes,indices=target.index.array
  const p=new Vector3(),normal=new Vector3(),tri=new Triangle(),hit={}
  for(const i of new Set(source.index.array)){
    p.fromBufferAttribute(position,i)
    if(!target.boundsTree.closestPointToPoint(p,hit,0,crossed?Infinity:best))continue
    if(!crossed){best=Math.min(best,hit.distance);continue}
    if(hit.distance<=-best)continue
    const j=3*hit.faceIndex
    tri.setFromAttributeAndIndices(target.attributes.position,indices[j],indices[j+1],indices[j+2])
    tri.getNormal(normal)
    if(p.sub(hit.point).dot(normal)<-.999*hit.distance)best=-hit.distance
  }
  return best
}

// For a horizontal support use the true minimum of the selected faces.
// Check triangle crossings even when no vertex falls inside the opposite
// patch. Sample distances from vertices to faces in both directions.
export function inspectContact(patch,other=0){
  if(!patch||other==null)return null
  if(typeof other==='number'){
    let low=Infinity
    for(const i of patch.index.array)low=Math.min(low,patch.attributes.position.getY(i))
    return {distance:low-other,sampled:false}
  }
  const a=tree(patch),b=tree(other)
  const crossed=a.boundsTree.bvhcast(b.boundsTree,new Matrix4(),{
    intersectsTriangles:(x,y)=>x.intersectsTriangle(y)
  })
  const best=separation(a,b,crossed,crossed?0:Infinity)
  return {distance:separation(b,a,crossed,best),sampled:true}
}
