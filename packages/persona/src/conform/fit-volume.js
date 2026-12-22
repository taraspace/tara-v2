import {Quaternion,Vector3} from 'three'

// Fit a rigid map to weighted paired surface samples. The dominant
// eigenvector of Horn's symmetric 4x4 matrix is a unit quaternion.
function volume(source,target,indices){
  const center=new Vector3(),destination=new Vector3(),a=new Vector3(),p=new Vector3()
  let sum=0
  for(const [v,w] of indices){
    center.addScaledVector(a.fromArray(source,3*v),w)
    destination.addScaledVector(a.fromArray(target,3*v),w)
    sum+=w
  }
  if(sum<1e-8)return null
  center.divideScalar(sum);destination.divideScalar(sum)
  let xx=0,xy=0,xz=0,yx=0,yy=0,yz=0,zx=0,zy=0,zz=0
  for(const [v,w] of indices){
    a.fromArray(source,3*v).sub(center).multiplyScalar(w)
    p.fromArray(target,3*v).sub(destination)
    xx+=a.x*p.x;xy+=a.x*p.y;xz+=a.x*p.z
    yx+=a.y*p.x;yy+=a.y*p.y;yz+=a.y*p.z
    zx+=a.z*p.x;zy+=a.z*p.y;zz+=a.z*p.z
  }
  const h=[xx-yy-zz,xy+yx,xz+zx,yz-zy,
    xy+yx,yy-zz-xx,yz+zy,zx-xz,
    xz+zx,yz+zy,zz-xx-yy,xy-yx,
    yz-zy,zx-xz,xy-yx,xx+yy+zz]
  const u=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]
  for(let pass=0;pass<10;pass++){
    for(let i=0;i<3;i++)for(let j=i+1;j<4;j++){
      if(Math.abs(h[i*4+j])<1e-11)continue
      const angle=.5*Math.atan2(2*h[i*4+j],h[i*5]-h[j*5])
      const c=Math.cos(angle),s=Math.sin(angle)
      const rotate=(m,k,l)=>{
        const x=m[k],y=m[l]
        m[k]=c*x+s*y;m[l]=c*y-s*x
      }
      for(let k=0;k<4;k++){
        rotate(u,i*4+k,j*4+k)
        rotate(h,i*4+k,j*4+k)
      }
      for(let k=0;k<4;k++)rotate(h,i+4*k,j+4*k)
    }
  }
  let best=0
  for(let j=1;j<4;j++)if(h[5*j]>h[5*best])best=j
  const rotation=new Quaternion().fromArray(u,4*best).normalize()
  return {center,destination,rotation}
}

function samples(b,groups,known){
  const sets=Array.from(b.parents,()=>[])
  for(let i=0;i<b.vertexCount;i++){
    if(known&&!known[i])continue
    for(let t=b.offsets[i];t<b.offsets[i+1];t++){
      const root=groups[b.jointIds[t]]
      if(root>=0)sets[root].push([i,b.weights[t]**2])
    }
  }
  return sets
}

export function seedPose(b,state,axes,rig,target,known){
  const active=new Set(axes.map(x=>x.j))
  const group=new Int16Array(b.parents.length).fill(-1)
  for(let j=1;j<group.length;j++)group[j]=active.has(j)?j:group[b.parents[j]]
  const sets=samples(b,group,known)
  const rotations=new Float32Array(b.jointRotation.length),delta=[new Quaternion()]
  for(let j=0;j<group.length;j++){
    if(j){
      const fit=sets[j].length>12&&volume(b.base,target,sets[j])
      delta[j]=fit?.rotation??delta[b.parents[j]]
    }
    delta[j].clone().multiply(rig.bind[j]).toArray(rotations,4*j)
  }
  rig.fromAngles(state,rotations)
}

export function estimateEnds(b,reference,positions,joints,rotations,scale,referenceJoints){
  const group=new Int16Array(b.parents.length).fill(-1)
  for(let j=1;j<group.length;j++){
    if(/^(hand|foot)_[lr]$/.test(b.jointNames[j]))group[j]=j
    else group[j]=group[b.parents[j]]
  }
  const sets=samples(b,group),out=joints.slice(),q=rotations.slice(),deltas=new Float32Array(joints.length)
  const maps=sets.map(indices=>indices.length?volume(reference,positions,indices):null)
  for(let j=0;j<group.length;j++){
    const fit=maps[group[j]]
    if(!fit)continue
    const {center,destination,rotation}=fit
    new Vector3().fromArray(referenceJoints,3*j).sub(center).applyQuaternion(rotation).add(destination).toArray(out,3*j)
    new Quaternion().fromArray(rotations,4*j).premultiply(rotation).normalize().toArray(q,4*j)
    for(let k=j*3;k<j*3+3;k++)deltas[k]=(out[k]-joints[k])/scale
  }
  return {positions:out,rotations:q,deltas}
}
