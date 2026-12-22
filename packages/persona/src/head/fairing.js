import {Vector3} from 'three'
import {smooth} from '../math/mesh.js'
import {surface} from './smoothing.js'

// For each interior edge i-j, k and l are its opposite corners. The two
// triangles form a hinge. Include the hinges along the brush boundary so
// the surface also meets the surrounding, stationary skin smoothly.
export function hinges({offsets,neighbors}){
  const edges=[]
  for(let i=0;i+1<offsets.length;i++)for(let a=offsets[i];a<offsets[i+1];a+=2){
    const j=neighbors[a]
    if(j<=i)continue
    for(let b=offsets[i];b<offsets[i+1];b+=2)if(neighbors[b+1]===j){
      edges.push(i,j,neighbors[a+1],neighbors[b])
      break
    }
  }
  return new Uint32Array(edges)
}

const vector=size=>new Float64Array(size)

// Minimize the change in position plus remaining edge bend. Each constraint
// touches just four vertices, so apply its outer product directly during a
// diagonally preconditioned conjugate gradient solve. Index 0 is fixed skin.
function solve(mass,diagonal,r,ids,w){
  const n=r.length,x=vector(n),d=vector(n),q=vector(n)
  let energy=0
  for(let i=1;i<n;i++)energy+=r[i]*(d[i]=r[i]/diagonal[i])
  const tolerance=Math.max(1e-18,energy*1e-10)
  for(let step=0;step<180&&energy>tolerance;step++){
    for(let i=1;i<n;i++)q[i]=d[i]*mass[i]
    for(let t=0;t<ids.length;t+=4){
      const a=ids[t],b=ids[t+1],c=ids[t+2],e=ids[t+3]
      const u=w[t],v=w[t+1],s=w[t+2],z=w[t+3]
      const f=u*d[a]+v*d[b]+s*d[c]+z*d[e]
      q[a]+=f*u;q[b]+=f*v;q[c]+=f*s;q[e]+=f*z
    }
    let dot=0
    for(let i=1;i<n;i++)dot+=d[i]*q[i]
    if(!(dot>0))break
    const alpha=energy/dot
    let next=0
    for(let i=1;i<n;i++){
      x[i]+=alpha*d[i]
      r[i]-=alpha*q[i]
      next+=r[i]*r[i]/diagonal[i]
    }
    const beta=next/energy
    for(let i=1;i<n;i++)d[i]=r[i]/diagonal[i]+beta*d[i]
    energy=next
  }
  return x
}

// One unknown per vertex, along its own surface normal in physical mm.
// This avoids sliding vertices across the face or averaging through a lip.
// Fit the whole patch together so tapering off towards a pin, crease or
// brush edge does not stamp the outline of that constraint into the skin.
export function fairSurface(p,mesh,rows,radius){
  const {n,area}=surface(p,mesh.faces),{edges}=mesh
  const index=new Uint32Array(mesh.n),size=rows.length+1
  const mass=vector(size),diagonal=vector(size),r=vector(size),mask=vector(mesh.n)
  const scale=Math.min(.32*radius,4.8)**4
  for(const [i,row] of rows.entries()){
    const {id}=row
    index[id]=i+1
    mask[id]=row.mask
    mass[i+1]=diagonal[i+1]=Math.max(1e-9,area[id]/(6*scale*Math.max(1e-12,row.mask**2)))
  }
  const ids=[],w=[]
  const origin=new Vector3(),e=new Vector3(),a=new Vector3(),b=new Vector3()
  const mid=new Vector3(),v=new Vector3()
  function coefficient(id,value,target){
    const ix=index[id],g=value*v.fromArray(n,3*id).dot(mid)
    diagonal[ix]+=g*g
    r[ix]-=g*target
    ids.push(ix);w.push(g)
  }
  for(let t=0;t<edges.length;t+=4){
    const i=edges[t],j=edges[t+1],k=edges[t+2],l=edges[t+3]
    if(!index[i]&&!index[j]&&!index[k]&&!index[l])continue
    origin.fromArray(p,3*i)
    e.fromArray(p,3*j).sub(origin)
    a.fromArray(p,3*k).sub(origin)
    b.fromArray(p,3*l).sub(origin)
    const length2=e.lengthSq()
    if(length2<1e-12)continue
    const u=a.dot(e)/length2,v=b.dot(e)/length2
    const ha=a.addScaledVector(e,-u).length(),hb=b.addScaledVector(e,-v).length()
    if(Math.min(ha,hb)<1e-6)continue
    a.divideScalar(ha);b.divideScalar(hb)
    // The unit altitudes sum to zero on a flat patch. Their component
    // along the bisector is twice the sine of half the signed bend angle.
    mid.subVectors(a,b).cross(e).normalize()
    const bend=a.add(b).dot(mid),soft=smooth(1.05,.32,Math.abs(bend))
    if(!soft)continue
    const weight=Math.sqrt(2*e.length()/(ha+hb)*soft)
    const target=weight*bend*soft*.25*(mask[i]+mask[j]+mask[k]+mask[l])
    coefficient(i,weight*((u-1)/ha+(v-1)/hb),target)
    coefficient(j,-weight*(u/ha+v/hb),target)
    coefficient(k,weight/ha,target)
    coefficient(l,weight/hb,target)
  }
  const result=solve(mass,diagonal,r,ids,w)
  for(const [i,row] of rows.entries()){
    const distance=.65*Math.tanh(result[i+1]/.65)
    row.delta=new Vector3().fromArray(n,3*row.id).multiplyScalar(distance)
  }
}
