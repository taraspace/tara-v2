import {deform} from '../epic/shape.js'
import {controls,skeleton,rawFor,jointCenters,blendSkin,applySkin} from './fit-skeleton.js'

const N=581

// The identity model is linear before skinning. Differentiate the much
// smaller set of bone matrices for pose, then interpolate their derivatives
// using exactly the same skin weights as the forward evaluation.
function poseJacobian(rig,frame,axes,active){
  const {state,centers,palette}=frame
  const blocks=Array.from({length:centers.length/3},()=>[])
  const tmp=state.slice(),h=.002
  for(const {id} of axes){
    if(!active[id])continue
    tmp[id]+=h
    const shifted=rig.evaluate(tmp,centers)
    tmp[id]=state[id]
    for(let j=0;j<blocks.length;j++){
      const a=j*12
      let max=0
      for(let k=a;k<a+12;k++)max=Math.max(max,Math.abs(shifted[k]-palette[k]))
      if(max<1e-10)continue
      const d=new Float64Array(12)
      for(let k=0;k<12;k++)d[k]=(shifted[a+k]-palette[a+k])/h
      blocks[j].push({id,d})
    }
  }
  return blocks
}

// Solve the normal equations in double precision. Locking or equating
// controls is done before factorization so neither leaks into a free mode.
function solve(matrix,rhs,active,twins,state,penalty,damping){
  const ids=[]
  for(let i=0;i<N;i++){
    if(!active[i])continue
    const d=matrix[i*N+i]
    matrix[i*N+i]+=penalty[i]+d*damping+1e-9
    rhs[i]-=penalty[i]*state[i]
    const other=twins?.[i]??-1
    if(other===-1||!active[other]){
      ids.push(i)
      continue
    }
    for(let j=0;j<N;j++)matrix[other*N+j]+=matrix[i*N+j]
    for(let j=0;j<N;j++)matrix[j*N+other]+=matrix[j*N+i]
    rhs[other]+=rhs[i]
  }
  const n=ids.length,a=new Float64Array(n*n),step=new Float64Array(N)
  for(let i=0;i<n;i++){
    const row=ids[i],base=n*i
    let v=rhs[row]
    for(let j=0;j<=i;j++){
      let sum=matrix[row*N+ids[j]]
      for(let k=0;k<j;k++)sum-=a[base+k]*a[j*n+k]
      if(j===i){
        if(!(sum>0))throw Error('The scan constraints do not determine a stable fit.')
        a[base+i]=Math.sqrt(sum)
      }else{
        a[base+j]=sum/a[n*j+j]
        v-=a[base+j]*step[ids[j]]
      }
    }
    step[row]=v/a[base+i]
  }
  for(let i=n-1;i>=0;i--){
    const id=ids[i]
    for(let j=i+1;j<n;j++)step[id]-=a[j*n+i]*step[ids[j]]
    step[id]/=a[i*n+i]
  }
  if(twins)for(let i=0;i<twins.length;i++)if(twins[i]>=0&&active[i]&&active[twins[i]])step[i]=step[twins[i]]
  return step
}

export function optimizer(b){
  const {names,axes}=controls(b),rig=skeleton(b,axes)
  const twins=Int32Array.from(b.rawNames,name=>name.includes('_r_')?b.rawNames.indexOf(name.replace('_r_','_l_')):-1)
  function evaluate(state){
    const raw=rawFor(b,state),rest=deform(b,raw),centers=jointCenters(b,raw,rest)
    const posed=state.subarray(447,580).some(x=>x!==0)
    const palette=rig.evaluate(state,centers).slice()
    const blend=posed?blendSkin(b,palette):null
    const positions=applySkin(state,rest,blend)
    return {state,raw,rest,centers,palette,blend,positions}
  }
  function step(frame,{active,penalty,symmetry=false,damping=0,poseChain=0},constraints){
    const {state,blend,positions,rest}=frame,scale=state[580]
    const a=new Float64Array(N*N),rhs=new Float64Array(N)
    const x=new Float64Array(N),y=new Float64Array(N),z=new Float64Array(N),ids=new Int32Array(N)
    const seen=new Int32Array(N)
    const pose=poseJacobian(rig,frame,axes,active)
    let row=0,cost=0
    // One residual can constrain a point (pin) or distance along a normal
    // (scan). Keep the sparse local basis here, then add its 15 global
    // linear combinations to the accumulated system once per iteration.
    function add(i,tx,ty,tz,weight,nx=0,ny=0,nz=0,isJoint=false){
      const k=i*3,m=4*k
      let count=0
      ++row
      if(isJoint){
        // A skeleton landmark follows the joint center. Its local shape
        // columns come from the proportion basis rather than the mesh.
        for(let t=0;t<50;t++){
          const id=t+379
          const u=b.jointBasis[k*50+t],v=b.jointBasis[(k+1)*50+t],w=b.jointBasis[(k+2)*50+t]
          if(!(u||v||w))continue
          ids[count++]=id
          const p=frame.palette
          x[id]=u*p[m]+v*p[m+3]+w*p[m+6]
          y[id]=u*p[m+1]+v*p[m+4]+w*p[m+7]
          z[id]=u*p[m+2]+v*p[m+5]+w*p[m+8]
        }
      }else for(let j=b.basisOffsets[i];j<b.basisOffsets[i+1];j++){
        const id=b.basisIds[j],p=j*3
        const u=b.basis[p],v=b.basis[p+1],w=b.basis[p+2]
        ids[count++]=id
        x[id]=blend?u*blend[m]+v*blend[m+3]+w*blend[m+6]:u
        y[id]=blend?u*blend[m+1]+v*blend[m+4]+w*blend[m+7]:v
        z[id]=blend?u*blend[m+2]+v*blend[m+5]+w*blend[m+8]:w
      }
      for(let j=444;j<447;j++)if(active[j]){
        ids[count++]=j
        x[j]=j===444?100:0;y[j]=j===445?100:0;z[j]=j===446?100:0
      }
      const source=isJoint?frame.centers:rest
      const px=source[k],py=source[k+1],pz=source[k+2]
      const end=isJoint?1:b.offsets[i+1]
      for(let j=isJoint?0:b.offsets[i];j<end;j++){
        const block=pose[isJoint?i:b.jointIds[j]],w=isJoint?1:b.weights[j]
        for(let s=0;s<block.length;s++){
          const {id,d}=block[s]
          if(seen[id]!==row){
            seen[id]=row;ids[count++]=id
            x[id]=y[id]=z[id]=0
          }
          x[id]+=w*(px*d[0]+py*d[3]+pz*d[6]+d[9])
          y[id]+=w*(px*d[1]+py*d[4]+pz*d[7]+d[10])
          z[id]+=w*(px*d[2]+py*d[5]+pz*d[8]+d[11])
        }
      }
      let fx=positions[k],fy=positions[k+1],fz=positions[k+2]
      if(isJoint){
        const p=frame.palette
        fx=scale*(px*p[m]+py*p[m+3]+pz*p[m+6]+p[m+9]+100*state[444])
        fy=scale*(px*p[m+1]+py*p[m+4]+pz*p[m+7]+p[m+10]+100*state[445])
        fz=scale*(px*p[m+2]+py*p[m+5]+pz*p[m+8]+p[m+11]+100*state[446])
      }
      if(active[580]){
        ids[count++]=580
        x[580]=fx/(scale*scale)
        y[580]=fy/(scale*scale)
        z[580]=fz/(scale*scale)
      }
      const u=(tx-fx)/scale,v=(ty-fy)/scale,w=(tz-fz)/scale
      const weight2=weight*scale*scale
      if(nx||ny||nz){
        const e=u*nx+v*ny+w*nz
        cost+=weight2*e*e
        for(let j=0;j<count;j++){
          const id=ids[j]
          x[id]=nx*x[id]+ny*y[id]+nz*z[id]
          const r=weight2*x[id]
          rhs[id]+=r*e
          for(let h=0;h<=j;h++)a[id*N+ids[h]]+=r*x[ids[h]]
        }
      }else{
        cost+=weight2*(u*u+v*v+w*w)
        for(let j=0;j<count;j++){
          const id=ids[j],dx=weight2*x[id],dy=weight2*y[id],dz=weight2*z[id]
          rhs[id]+=dx*u+dy*v+dz*w
          for(let h=0;h<=j;h++){
            const t=ids[h]
            a[id*N+t]+=dx*x[t]+dy*y[t]+dz*z[t]
          }
        }
      }
    }
    constraints(add)
    if(!row)throw Error('No matching samples. Check scan alignment, winding and landmark positions.')
    // A pose derivative may occur on multiple skin branches. The order of
    // those branches differs between vertices, so combine both triangles.
    for(let i=0;i<N;i++)for(let j=0;j<i;j++)a[j*N+i]=a[i*N+j]+=a[j*N+i]
    for(let g=429;g<444;g++){
      if(!active[g])continue
      for(let j=0;j<429;j++){
        const v=b.globalBasis[15*j+g-429]
        rhs[g]+=v*rhs[j]
        for(let i=0;i<N;i++)a[g*N+i]+=v*a[j*N+i]
      }
      for(let i=0;i<N;i++)a[i*N+g]=a[g*N+i]
      for(let j=0;j<429;j++)a[g*N+g]+=b.globalBasis[15*j+g-429]*a[g*N+j]
    }
    for(let i=0;i<N;i++)if(active[i])cost+=penalty[i]*state[i]**2
    // Adjacent spinal segments have the same local axes. Penalize sharp
    // changes of curvature where a few samples would otherwise over-bend
    // one joint and counter-rotate the next.
    if(poseChain)for(let i=453;i<474;i++){
      const j=i-3
      if(!active[i]||!active[j])continue
      const d=state[i]-state[j],weight=poseChain*poseChain
      a[i*N+i]+=weight;a[j*N+j]+=weight
      a[i*N+j]-=weight;a[j*N+i]-=weight
      rhs[i]-=weight*d;rhs[j]+=weight*d
      cost+=weight*d*d
    }
    const change=solve(a,rhs,active,symmetry?twins:null,state,penalty,damping)
    return {change,cost}
  }
  return {rig,axes,names,evaluate,step}
}
