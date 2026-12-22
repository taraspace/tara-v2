// Call enableFullSkin(gltf.scene) immediately after GLTFLoader.parseAsync.
// The file itself is standard glTF with multiple JOINTS_n / WEIGHTS_n sets.
// This optional adapter teaches Three's WebGLRenderer about the extra sets.
import {Matrix4,Vector3,MeshDepthMaterial,MeshDistanceMaterial,RGBADepthPacking} from 'three'
const installed=new WeakSet(),setup=new WeakSet()
function sets(geometry){
  const a=geometry.attributes
  const weights=[a.skinWeight],joints=[a.skinIndex]
  for(let n=1;a['weights_'+n]&&a['joints_'+n];n++){
    weights.push(a['weights_'+n]);joints.push(a['joints_'+n])
  }
  if(weights.length<2)return
  if(!setup.has(geometry)){
    // GLTFLoader normalizes the first four weights to unity unconditionally.
    // The remaining sets preserve their original mass.
    const count=weights[0].count
    for(let i=0;i<count;i++){
      let tail=0,sum=0
      for(let k=0;k<weights.length;k++)for(let c=0;c<4;c++){
        const w=weights[k].getComponent(i,c)
        if(!Number.isFinite(w)||w<0)throw Error('Invalid skin weights.')
        if(k===0)sum+=w
        else tail+=w
      }
      if(tail>1.00001||sum<1e-8)throw Error('Invalid GLB influence distribution.')
      const factor=Math.max(0,1-tail)/sum
      for(let c=0;c<4;c++)weights[0].setComponent(i,c,weights[0].getComponent(i,c)*factor)
    }
    weights[0].needsUpdate=true
    setup.add(geometry)
  }
  return {weights,joints}
}
function patchMaterial(mat,count){
  let fields='',accumulate=''
  for(let k=1;k<count;k++){
    fields+='attribute vec4 weights_'+k+';\nattribute vec4 joints_'+k+';\n'
    for(const c of 'xyzw')accumulate+='if (weights_'+k+'.'+c+' > 0.) joinedSkin += weights_'+k+'.'+c+' * getBoneMatrix(joints_'+k+'.'+c+');\n'
  }
  const old=mat.onBeforeCompile,cache=mat.customProgramCacheKey()
  mat.onBeforeCompile=function(shader,renderer){
    old.call(this,shader,renderer)
    shader.vertexShader=fields+shader.vertexShader
      .replace('#include <skinbase_vertex>',`#include <skinbase_vertex>
      mat4 joinedSkin = skinWeight.x * boneMatX + skinWeight.y * boneMatY + skinWeight.z * boneMatZ + skinWeight.w * boneMatW;
      ${accumulate}
      `)
      .replace('#include <skinnormal_vertex>',`
      mat4 skinMatrix = bindMatrixInverse * joinedSkin * bindMatrix;
      objectNormal = (skinMatrix * vec4(objectNormal,0.)).xyz;
      #ifdef USE_TANGENT
        objectTangent = (skinMatrix * vec4(objectTangent,0.)).xyz;
      #endif
      `)
      .replace('#include <skinning_vertex>',`
      transformed = (bindMatrixInverse * joinedSkin * bindMatrix * vec4(transformed,1.)).xyz;
      `)
  }
  mat.customProgramCacheKey=()=>cache+'|joined-'+count
  mat.needsUpdate=true
  return mat
}
export function enableFullSkin(scene){
  let total=0
  scene.traverse(mesh=>{
    if(!mesh.isSkinnedMesh||installed.has(mesh))return
    const data=sets(mesh.geometry)
    if(!data)return
    const {weights,joints}=data
    const m=new Matrix4(),src=new Vector3(),v=new Vector3()
    const copy=mat=>patchMaterial(mat.clone(),weights.length)
    mesh.material=Array.isArray(mesh.material)?mesh.material.map(copy):copy(mesh.material)
    mesh.customDepthMaterial=patchMaterial(new MeshDepthMaterial({depthPacking:RGBADepthPacking}),weights.length)
    mesh.customDistanceMaterial=patchMaterial(new MeshDistanceMaterial(),weights.length)
    mesh.applyBoneTransform=function(id,out){
      const {bones,boneInverses}=this.skeleton
      src.copy(out).applyMatrix4(this.bindMatrix)
      out.setScalar(0)
      for(let k=0;k<weights.length;k++)for(let i=0;i<4;i++){
        const w=weights[k].getComponent(id,i)
        if(!w)continue
        const joint=joints[k].getComponent(id,i)
        m.multiplyMatrices(bones[joint].matrixWorld,boneInverses[joint])
        out.addScaledVector(v.copy(src).applyMatrix4(m),w)
      }
      return out.applyMatrix4(this.bindMatrixInverse)
    }
    mesh.boundingBox=mesh.boundingSphere=null
    installed.add(mesh);total++
  })
  return total
}
