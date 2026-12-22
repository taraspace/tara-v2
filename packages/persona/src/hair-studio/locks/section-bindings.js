import {N,stride} from '../curves.js'
import {localOffset} from './frames.js'
import {sectionRisks} from './contact-bends.js'
import {blockSize,blocksPerFiber,fiberSeed} from './view-bins.js'

// Estimate the world-space error of replacing two spans by their chord.
// Use perpendicular distance since trimming can redistribute knot spacing.
// Preserve tight curls and abrupt changes of direction even at small scale.
export function sectionLayout(fibers,contact,rig,fiberLocks){
  const {out,ids}=fibers,risks=sectionRisks(out,contact)
  const error=new Uint8Array(risks.length),body=new Uint8Array(risks.length)
  const round=new Uint8Array(risks.length)
  let capacity=0
  for(let i=0;i<ids.length;i++){
    const kind=rig?.frames.kinds?.[fiberLocks[i]]
    const curve=kind==='curl'||kind==='braid'||kind==='wave'
    for(let b=0;b<blocksPerFiber;b++){
      const s=i*blocksPerFiber+b,start=b*blockSize
      let worst=0
      for(let j=start;j<start+blockSize&&j+2<N;j+=2){
        const k=i*stride+j*3
        const x=out[k+6]-out[k],y=out[k+7]-out[k+1],z=out[k+8]-out[k+2]
        const u=out[k+3]-out[k],v=out[k+4]-out[k+1],w=out[k+5]-out[k+2]
        const t=Math.min(1,Math.max(0,(x*u+y*v+z*w)/(x*x+y*y+z*z||1)))
        const e=(u-x*t)**2+(v-y*t)**2+(w-z*t)**2
        worst=Math.max(worst,e)
        if(Math.min(out[k+1],out[k+4],out[k+7])<=1.55)body[s]=1
      }
      // Stagger the transition so an orbit or dolly does not replace a
      // whole straight lock in a single frame. Units of 0.1 mm.
      error[s]=Math.min(255,Math.ceil(Math.sqrt(worst)*10000+fiberSeed(s)*3))
      // Extra render samples go only to visible, curved spans. The
      // original points and the physical chain remain untouched.
      if(curve&&worst>1.6e-6)round[s]=1
      capacity+=risks[s]?4:2
    }
  }
  return {risks,error,body,round,capacity}
}

// A unit tangent in the lock basis, octahedrally encoded into two 11-bit
// integers. Both fit exactly in the fourth float of the existing path texel.
// Avoid fetching and collision-projecting two extra knots per ribbon vertex.
export function packedTangent(frame,station,p,start,j){
  const left=start+3*Math.max(0,j-1),right=start+3*Math.min(N-1,j+1)
  const dx=p[right]-p[left],dy=p[right+1]-p[left+1],dz=p[right+2]-p[left+2]
  const {normals:n,binormals:b,tangents:t}=frame,k=station*3
  let x=dx*n[k]+dy*n[k+1]+dz*n[k+2],y=dx*b[k]+dy*b[k+1]+dz*b[k+2]
  const z=dx*t[k]+dy*t[k+1]+dz*t[k+2]
  const r=Math.abs(x)+Math.abs(y)+Math.abs(z)
  if(r>1e-10){x/=r;y/=r}
  else{x=0;y=0}
  if(z<0&&r>1e-10){
    const u=x
    x=(1-Math.abs(y))*(x<0?-1:1)
    y=(1-Math.abs(u))*(y<0?-1:1)
  }
  return Math.round((x+1)*1023)+2048*Math.round((y+1)*1023)
}

// These texture-ready paths depend on the settled cut alone. Keep them
// in the worker's fitted bake, separate from camera and live dye state.
export function bindSections(fibers,rig,fiberLocks,contact){
  const {out:p,ids}=fibers,n=ids.length
  const layout=sectionLayout(fibers,contact,rig,fiberLocks)
  const path=new Float32Array(8*N*Math.ceil(n/8)*4)
  const tipLengths=new Float32Array(n)
  for(let i=0;i<n;i++){
    const lock=fiberLocks[i],q=(i+1)*stride-3
    tipLengths[i]=Math.hypot(p[q]-p[q-3],p[q+1]-p[q-2],p[q+2]-p[q-1])
    for(let j=0;j<N;j++){
      const k=(i*N+j)*4
      localOffset(rig.frames,lock*N+j,p,i*stride+j*3,path,k)
      path[k+3]=packedTangent(rig.frames,lock*N+j,p,i*stride,j)
    }
  }
  return {path,tipLengths,layout}
}
