import {Matrix3,Vector3} from 'three'

// Polar decomposition of the cross covariance gives the least-squares
// rotation. Normalize each Newton step to handle long, thin phalanges.
function polar(m,aux){
  if(m.determinant()<=0)return m.identity()
  const norm=a=>Math.hypot(...a.elements)
  for(let i=0;i<8;i++){
    aux.copy(m).invert().transpose()
    const scale=Math.sqrt(norm(aux)/norm(m))
    let delta=0
    for(let j=0;j<9;j++){
      const v=m.elements[j],next=.5*(v*scale+aux.elements[j]/scale)
      delta=Math.max(delta,Math.abs(next-v))
      m.elements[j]=next
    }
    if(delta<1e-9)break
  }
  return m
}

function mean(v,c){
  c.set(0,0,0)
  for(let i=0;i<v.length;i+=3){
    c.x+=v[i]
    c.y+=v[i+1]
    c.z+=v[i+2]
  }
  return c.multiplyScalar(3/v.length)
}
function crossCovariance(matrix,p,q,center){
  const e=matrix.elements
  e.fill(0)
  for(let i=0;i<p.length;i+=3){
    const x=p[i]-center.x,y=p[i+1]-center.y,z=p[i+2]-center.z
    for(let j=0;j<3;j++){
      e[3*j]+=x*q[i+j]
      e[3*j+1]+=y*q[i+j]
      e[3*j+2]+=z*q[i+j]
    }
  }
  return matrix
}

// Fit each bone's dimensions once in the current identity's neutral
// frame. Posed anchors may stretch but their bone may only turn and move.
export function rigidPart(source,anchors,sign){
  const c=new Vector3(),v=new Vector3(),aux=new Matrix3()
  const zero=new Vector3(),origin=mean(anchors,new Vector3())
  const local=anchors.map((x,i)=>(x-origin.getComponent(i%3))*(i%3?1:sign))
  const reference=local.slice(),rest=source.slice()
  const inverse=crossCovariance(new Matrix3(),local,local,zero).invert()
  const fit=new Matrix3(),rotation=new Matrix3()
  function calibrate(points){
    crossCovariance(fit,points,local,mean(points,c)).multiply(inverse)
    for(let i=0;i<local.length;i+=3)v.fromArray(local,i).applyMatrix3(fit).toArray(reference,i)
    for(let i=0;i<source.length;i+=3){
      v.fromArray(source,i).sub(origin)
      v.x*=sign
      v.applyMatrix3(fit).toArray(rest,i)
    }
  }
  function pose(points,out){
    crossCovariance(rotation,points,reference,mean(points,c))
    polar(rotation,aux)
    for(let i=0;i<out.length;i+=3)v.fromArray(rest,i).applyMatrix3(rotation).add(c).toArray(out,i)
  }
  return {calibrate,pose,rotation}
}
