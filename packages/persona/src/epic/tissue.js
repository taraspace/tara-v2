// Stable Neo-Hookean XPBD, in metres, seconds, kg and Pa. Each linear
// tetrahedron carries a pair of coupled constraints. Solving the 2x2
// system together cancels the opposing forces at rest even on coarse cages.
// Macklin & Müller, MIG 2021, equations 8, 12–15 and Algorithm 1.
import {Vector3} from 'three'
const vec=()=>new Vector3()
const vectors=n=>Array.from({length:n},vec)

function element(nodes,ids){
  const [o,a,b,c]=ids.map(i=>nodes[i].rest)
  const x=a.clone().sub(o),y=b.clone().sub(o),z=c.clone().sub(o)
  const u=vec().crossVectors(y,z),v=vec().crossVectors(z,x),w=vec().crossVectors(x,y)
  const det=x.dot(u)
  if(Math.abs(det)<1e-11)throw Error('Degenerate tissue element')
  for(const t of [u,v,w])t.divideScalar(det)
  const volume=Math.abs(det)/6
  const points=ids.map(i=>nodes[i])
  for(const p of points)p.mass+=volume*980/4
  return {points,grad:[vec().sub(u).sub(v).sub(w),u,v,w],volume,ld:0,lh:0}
}

export function tissue(rest,indices,fixed){
  const nodes=rest.map((r,i)=>({rest:r,pos:r.clone(),old:r.clone(),velocity:vec(),mass:0,volumeGrad:vec(),
    pinned:i<fixed,inv:0}))
  const elements=indices.map(ids=>element(nodes,ids))
  for(const p of nodes)if(!p.pinned)p.inv=1/p.mass
  const [x,y,z,u,v,w]=vectors(6),d=vectors(4),h=vectors(4)
  // F = Ds Dm^-1. grad contains the barycentric shape gradients.
  function gradient(e){
    x.setScalar(0);y.setScalar(0);z.setScalar(0)
    for(let i=0;i<4;i++){
      const a=e.points[i].pos,g=e.grad[i]
      x.addScaledVector(a,g.x);y.addScaledVector(a,g.y);z.addScaledVector(a,g.z)
    }
    u.crossVectors(y,z);v.crossVectors(z,x);w.crossVectors(x,y)
    return x.dot(u)
  }
  function project(e,mu,bulk,dt){
    const J=gradient(e)
    const D=Math.sqrt(x.lengthSq()+y.lengthSq()+z.lengthSq())||1e-12
    const ad=1/(mu*e.volume*dt*dt),ah=1/(bulk*e.volume*dt*dt)
    let a=ad,b=0,c=ah
    for(let i=0;i<4;i++){
      const g=e.grad[i],k=e.points[i].inv
      const r=d[i].copy(x).multiplyScalar(g.x).addScaledVector(y,g.y).addScaledVector(z,g.z).divideScalar(D)
      const s=h[i].copy(u).multiplyScalar(g.x).addScaledVector(v,g.y).addScaledVector(w,g.z)
      a+=k*r.lengthSq();b+=k*r.dot(s);c+=k*s.lengthSq()
    }
    const rd=-D-ad*e.ld,rh=1+mu/bulk-J-ah*e.lh,det=a*c-b*b
    const dl=(c*rd-b*rh)/det,hl=(a*rh-b*rd)/det
    e.ld+=dl;e.lh+=hl
    for(let i=0;i<4;i++){
      const p=e.points[i]
      if(p.inv)p.pos.addScaledVector(d[i],p.inv*dl).addScaledVector(h[i],p.inv*hl)
    }
  }
  function step(dt,mu,iterations=3){
    for(const e of elements)e.ld=e.lh=0
    for(let pass=0;pass<iterations;pass++){
      for(let j=0;j<elements.length;j++){
        const e=elements[pass%2?elements.length-1-j:j]
        project(e,mu,mu*32,dt)
      }
    }
  }
  // Local compressibility still allows a soft cage to lose volume as
  // a whole. Project its integrated volume with a single hard constraint.
  function preserveVolume(){
    for(const p of nodes)p.volumeGrad.setScalar(0)
    let error=0,denom=0
    for(const e of elements){
      error+=(gradient(e)-1)*e.volume
      for(let i=0;i<4;i++){
        const g=e.grad[i],a=e.points[i].volumeGrad
        a.addScaledVector(u,g.x*e.volume).addScaledVector(v,g.y*e.volume).addScaledVector(w,g.z*e.volume)
      }
    }
    for(const p of nodes)denom+=p.inv*p.volumeGrad.lengthSq()
    if(denom>1e-16)for(const p of nodes)p.pos.addScaledVector(p.volumeGrad,-error*p.inv/denom)
  }
  function stats(){
    let volume=0,current=0,minJ=Infinity
    for(const e of elements){
      const j=gradient(e)
      volume+=e.volume;current+=e.volume*j
      minJ=Math.min(minJ,j)
    }
    return {mass:volume*980,volumeRatio:current/volume,minJ,elements:elements.length}
  }
  return {nodes,step,stats,preserveVolume}
}
