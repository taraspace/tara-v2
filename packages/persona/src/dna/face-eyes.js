// Facial accessory fit. The archive supplies sparse lid anchors,
// per-vertex influence weights, mean-value mesh and tear duct pairs.
// This browser implementation uses two Gauss–Newton steps per eye,
// each solved by a diagonally preconditioned 20-step conjugate gradient.
import {Quaternion,Vector3} from 'three'
import {requireDNA} from './format.js'
const v=(p,i)=>new Vector3().fromArray(p,3*i)
const vector=n=>new Float64Array(n)
const clamp=(x,lo,hi)=>Math.max(lo,Math.min(hi,x))
const dot=(a,b)=>{let s=0;for(let i=0;i<a.length;i++)s+=a[i]*b[i];return s}
const mean=p=>{
  const center=new Vector3()
  for(let i=0;i<p.length;i+=3){
    center.x+=p[i];center.y+=p[i+1];center.z+=p[i+2]
  }
  return center.multiplyScalar(3/p.length)
}

// Mixed Voronoi areas keep small, irregular triangles around the lid
// from dominating the constraint energy and the sampled normal.
function mesh(p,tris,needLaplacian=false){
  const count=p.length/3
  const normals=Array.from({length:count},()=>new Vector3())
  const area=vector(count)
  const rows=needLaplacian&&Array.from({length:count},()=>new Map())
  for(let i=0;i<tris.length;i+=3){
    const ids=[tris[i],tris[i+1],tris[i+2]]
    const x=ids.map(j=>v(p,j)),edge=x.map((a,k)=>x[(k+1)%3].clone().sub(a))
    const n=edge[0].clone().cross(edge[1]),twice=n.length()
    if(twice<1e-13)continue
    n.multiplyScalar(1/twice)
    const product=edge.map((a,k)=>-a.dot(edge[(k+2)%3]))
    const obtuse=product.findIndex(a=>a<=0)
    for(let k=0;k<3;k++){
      const id=ids[k],b=(k+1)%3,c=(k+2)%3
      const part=obtuse>=0?twice*(obtuse===k?.25:.125):
        (edge[k].lengthSq()*product[c]+edge[c].lengthSq()*product[b])/(8*twice)
      area[id]+=part
      normals[id].addScaledVector(n,part)
      if(rows){
        const L=edge[k].length(),R=edge[c].length()
        const cos=clamp(product[k]>0?product[k]/(L*R):product[k],-1+1e-12,1)
        const half=Math.sqrt((1-cos)/(1+cos))
        const row=rows[id]
        row.set(ids[b],(row.get(ids[b])||0)+half/L)
        row.set(ids[c],(row.get(ids[c])||0)+half/R)
      }
    }
  }
  for(const n of normals)n.normalize()
  if(rows)for(let i=0;i<count;i++){
    const row=rows[i]
    let sum=0
    for(const w of row.values())sum+=w
    if(!sum||!area[i])continue
    const scale=1/Math.sqrt(area[i])
    for(const [j,w] of row)row.set(j,-scale*w/sum)
    row.set(i,scale)
  }
  return {normals,rows}
}

// Invert each triangle in the center-relative frame. The inverse applied to
// a ray gives its unnormalized barycentric weights. Their sum gives 1/range.
function radial(p,faces){
  const center=mean(p)
  const {normals}=mesh(p,faces)
  const inv=vector(faces.length*3)
  for(let i=0;i<faces.length;i+=3){
    const a=v(p,faces[i]).sub(center),b=v(p,faces[i+1]).sub(center),c=v(p,faces[i+2]).sub(center)
    const u=b.clone().cross(c),det=u.dot(a)
    if(Math.abs(det)<1e-13)continue
    u.multiplyScalar(1/det).toArray(inv,3*i)
    c.clone().cross(a).multiplyScalar(1/det).toArray(inv,3*i+3)
    a.clone().cross(b).multiplyScalar(1/det).toArray(inv,3*i+6)
  }
  return point=>{
    const ray=point.clone().sub(center),length=ray.length()
    if(length<1e-7)return null
    ray.multiplyScalar(1/length)
    const {x,y,z}=ray
    let hit=-1,far=0,u,v1,w
    for(let k=0;k<inv.length;k+=9){
      const a=inv[k]*x+inv[k+1]*y+inv[k+2]*z
      if(a< -1e-8)continue
      const b=inv[k+3]*x+inv[k+4]*y+inv[k+5]*z
      if(b< -1e-8)continue
      const c=inv[k+6]*x+inv[k+7]*y+inv[k+8]*z
      if(c< -1e-8||a+b+c<=far)continue
      hit=k/3;u=a;v1=b;w=c;far=a+b+c
    }
    if(hit<0)return null
    const normal=normals[faces[hit]].clone().multiplyScalar(u)
    normal.addScaledVector(normals[faces[hit+1]],v1).addScaledVector(normals[faces[hit+2]],w).normalize()
    return {normal,ray,distance:length-1/far}
  }
}

// Assemble sparse residual rows, then apply JᵀJ without a dense matrix.
// Each unknown set contains individual XYZ deltas and one 6-DoF rigid step.
function leastSquares(n){
  const ids=[],coefficients=[],ends=[0],rhs=vector(n),diagonal=vector(n)
  const variable=(id,w)=>{if(w){ids.push(id);coefficients.push(w)}}
  function residual(error){
    for(let i=ends[ends.length-1];i<ids.length;i++){
      const w=coefficients[i],j=ids[i]
      diagonal[j]+=w*w
      rhs[j]-=error*w
    }
    ends.push(ids.length)
  }
  function solve(){
    const x=vector(n),r=rhs.slice(),p=vector(n),z=vector(n),q=vector(n)
    const reg=1e-5
    for(let i=0;i<n;i++)z[i]=p[i]=r[i]/(diagonal[i]+reg)
    let rz=dot(r,z)
    const limit=Math.max(1e-21,rz*1e-13)
    for(let pass=0;pass<20&&rz>limit;pass++){
      for(let i=0;i<n;i++)q[i]=reg*p[i]
      for(let row=1;row<ends.length;row++){
        const start=ends[row-1],end=ends[row]
        let s=0
        for(let i=start;i<end;i++)s+=coefficients[i]*p[ids[i]]
        for(let i=start;i<end;i++)q[ids[i]]+=coefficients[i]*s
      }
      const alpha=rz/dot(p,q)
      for(let i=0;i<n;i++){
        x[i]+=alpha*p[i];r[i]-=alpha*q[i]
        z[i]=r[i]/(diagonal[i]+reg)
      }
      const next=dot(r,z),beta=next/rz
      for(let i=0;i<n;i++)p[i]=z[i]+beta*p[i]
      rz=next
    }
    return x
  }
  return {variable,residual,solve}
}
const basis=[new Vector3(1,0,0),new Vector3(0,1,0),new Vector3(0,0,1)]
const cache=new WeakMap()
function optimize(t,i,side,target,cast){
  const suffix=i+'_'+side
  const ids=t['side'+suffix],points=t['points'+suffix],weights=t['weight'+suffix]
  const match=t['match'+suffix],params=t.meshes[i].eye
  const n=points.length,curr=Float64Array.from(points),offset=vector(n)
  let shape=cache.get(points)
  if(!shape){
    const rest=radial(t['eye'+side],t['faces'+side])
    shape=mesh(points,t['tris'+suffix],true)
    shape.depth=vector(ids.length)
    for(let j=0;j<ids.length;j++)if(weights[j]){
      const sample=rest(v(points,j))
      requireDNA(sample,'The archetype eyeball is not closed.')
      shape.depth[j]=sample.distance+params.offset
    }
    cache.set(points,shape)
  }
  for(let pass=0;pass<2;pass++){
    const system=leastSquares(n+6),center=mean(curr)
    const add=(id,point,normal,error,weight)=>{
      const scale=Math.sqrt(weight)
      const r=point.clone().sub(center).cross(normal)
      for(let k=0;k<3;k++){
        const value=scale*normal.getComponent(k)
        system.variable(id*3+k,value)
        system.variable(n+k,value)
        system.variable(n+3+k,scale*r.getComponent(k))
      }
      system.residual(scale*error)
    }
    for(const row of shape.rows)for(let k=0;k<3;k++){
      let error=0
      for(const [j,w]of row){
        const value=w*Math.sqrt(params.regularity)
        system.variable(j*3+k,value)
        error+=value*offset[j*3+k]
      }
      system.residual(error)
    }
    for(const j of match){
      const point=v(curr,j)
      for(let k=0;k<3;k++)add(j,point,basis[k],curr[3*j+k]-target[3*ids[j]+k],params.alignment)
    }
    for(let j=0;j<ids.length;j++)if(weights[j]){
      const point=v(curr,j),sample=cast(point)
      if(!sample)continue
      const error=(sample.distance-shape.depth[j])*sample.normal.dot(sample.ray)
      add(j,point,sample.normal,error,params.contact*weights[j]*weights[j])
    }
    const step=system.solve()
    const d=new Vector3().fromArray(step,n),axis=new Vector3().fromArray(step,n+3),angle=axis.length()
    const q=new Quaternion().setFromAxisAngle(axis.normalize(),angle)
    for(let j=0;j<ids.length;j++){
      const local=v(step,j)
      v(curr,j).sub(center).add(local).applyQuaternion(q).add(center).add(d).toArray(curr,3*j)
      v(offset,j).add(local).applyQuaternion(q).toArray(offset,3*j)
    }
  }
  for(let j=0;j<ids.length;j++)v(curr,j).toArray(target,3*ids[j])
}

export function fitEyes(t,p){
  const casts=[radial(p[4],t.faces0),radial(p[3],t.faces1)]
  for(const i of [5,7]){
    const original=p[i].slice()
    for(let j=0;j<2;j++)optimize(t,i,j,p[i],casts[j])
    for(const id of t['locks'+i])v(original,id).toArray(p[i],3*id)
  }
  const shell=p[5],edge=p[7],normals=[]
  for(const side of [0,1]){
    const key='5_'+side,ids=t['side'+key]
    const subset=vector(ids.length*3)
    for(let i=0;i<ids.length;i++)v(shell,ids[i]).toArray(subset,i*3)
    const fitted=mesh(subset,t['tris'+key]).normals
    for(let i=0;i<ids.length;i++)normals[ids[i]]=fitted[i]
  }
  // Paired inner corners have independent, authored correction shares.
  for(let j=0;j<t.tear5.length;j++){
    const a=t.tear5[j],b=t.tear7[j],normal=normals[a]
    const x=v(shell,a),y=v(edge,b)
    const gap=x.clone().sub(y).dot(normal)
    if(gap<0){
      x.addScaledVector(normal,-gap*t.meshes[5].eye.tear).toArray(shell,a*3)
      y.addScaledVector(normal,gap*t.meshes[7].eye.tear).toArray(edge,b*3)
    }
  }
}
