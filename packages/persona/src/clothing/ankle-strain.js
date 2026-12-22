import {Vector3} from 'three'
import {clamp} from '../math/mesh.js'

// A wale runs down the stocking. Measure its stretch independently of the
// hoop direction: a widening ankle can still shorten the fabric at the front.
// Cache one unit tangent per triangle in barycentric coordinates, so a rigid
// rotation costs nothing and cannot create folds.
export function ankleStrain({ref,restFaces,baseVertex,attrs,wrap,geometry},base){
  const ab=new Vector3(),ac=new Vector3(),a=new Vector3(),t=new Vector3()
  const faces=[],vertices=new Set()
  for(let j=0;j<restFaces.length;j+=3){
    const i=baseVertex[restFaces[j]]
    if(ref[3*i+1]<.041||ref[3*i+1]>.159||ref[3*i+2]<-.042)continue
    const b=baseVertex[restFaces[j+1]],c=baseVertex[restFaces[j+2]]
    a.fromArray(base,3*i)
    ab.fromArray(base,3*b).sub(a)
    ac.fromArray(base,3*c).sub(a)
    // Project the rest leg axis onto the fitted triangle using its Gram matrix.
    const cross=ab.dot(ac),bb=ab.lengthSq(),cc=ac.lengthSq()
    const weight=Math.sqrt(Math.max(0,bb*cc-cross*cross))
    if(weight<1e-9)continue
    const u=cc*ab.y-cross*ac.y,v=bb*ac.y-cross*ab.y
    const length=t.copy(ab).multiplyScalar(u).addScaledVector(ac,v).length()
    if(length<1e-15)continue
    faces.push({i,b,c,u:u/length,v:v/length,weight})
    for(const id of [i,b,c])vertices.add(id)
  }
  const ids=Uint32Array.from(vertices)
  // Playback needs every potentially active vertex, including a neutral
  // first pose and the duplicate vertices copied across the UV seam.
  for(const [source,copy] of wrap)if(vertices.has(source))vertices.add(copy)
  geometry.userData.waleIndices=Uint32Array.from(vertices).sort()
  const {position,damage,waleStrain}=attrs
  const mass=new Float32Array(baseVertex.length)
  return stretch=>{
    for(const id of ids)mass[id]=waleStrain[id]=0
    for(const {i,b,c,u,v,weight} of faces){
      if(damage[i]+damage[b]+damage[c]>2.4)continue
      a.fromArray(position,3*i)
      ab.fromArray(position,3*b).sub(a)
      ac.fromArray(position,3*c).sub(a)
      const ratio=ab.multiplyScalar(u).addScaledVector(ac,v).length()
      const value=weight*clamp(ratio*stretch-1,-.7,2)
      waleStrain[i]+=value;waleStrain[b]+=value;waleStrain[c]+=value
      mass[i]+=weight;mass[b]+=weight;mass[c]+=weight
    }
    for(const id of ids)if(mass[id])waleStrain[id]/=mass[id]
  }
}
