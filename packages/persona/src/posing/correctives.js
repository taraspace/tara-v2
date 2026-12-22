// Body archetype pose interpolation. The generated parameters come
// from the same manifest as the body archive. All distances are in radians.
import {Quaternion, Euler} from 'three'
import {balanceShoulders} from './shoulders.js'
import {predict} from '../character/student.js'
import {drivers,twists,count,rows,columns,basis,predictor} from './solver-data.js'

const setups=Object.entries(twists).map(([j,rules])=>[Number(j),rules])
// Joint metadata in the matching body DNA specifies quaternion blending.
// Each sparse rotation column supplies one XYZ vector in radians. Group the
// three components by joint and solver control once, in native column order.
function groupColumns(rows,columns){
  const count=rows.length,linearRows=[],rotationColumns=[]
  const byJoint=new Map()
  for(let i=0;i<count;i++){
    const channel=rows[i]%9
    if(channel<3||channel>5){linearRows.push(i);continue}
    const joint=(rows[i]/9)|0,control=columns[i]
    const key=joint*215+control
    if(!byJoint.has(key))byJoint.set(key,[joint,control,-1,-1,-1])
    byJoint.get(key)[channel-1]=i
  }
  rotationColumns.push(...Array.from(byJoint.values()).sort((a,b)=>a[0]-b[0]||a[1]-b[1]))
  return {linearRows,rotationColumns}
}
const standard=groupColumns(rows,columns)
const identity=new Quaternion()
// Mirror the native Float32 multiply-add rounding only where an angular
// distance magnifies last-bit changes in the driver coordinates.
const f=Math.fround

// Factor the Float32 driver
// matrix once, using scaled pivot order and its last-tie preference. A
// shifted driver can have a different interpolation matrix at every joint.
function inverse(input){
  const n=input.length
  const m=input.map(row=>Float32Array.from(row))
  const scale=Float32Array.from(m,row=>1/Math.max(...row.map(Math.abs)))
  const permute=new Uint16Array(n)
  for(let j=0;j<n;j++){
    let top=0,pivot=j
    for(let i=0;i<n;i++){
      let sum=m[i][j]
      for(let k=0;k<Math.min(i,j);k++)sum=f(sum-m[i][k]*m[k][j])
      m[i][j]=sum
      if(i<j)continue
      const score=f(scale[i]*Math.abs(sum))
      if(score>=top){top=score;pivot=i}
    }
    if(!Number.isFinite(top)||top<1e-12)throw Error('Degenerate pose regression')
    if(pivot!==j){
      const swap=m[pivot];m[pivot]=m[j];m[j]=swap
      scale[pivot]=scale[j]
    }
    permute[j]=pivot
    const factor=f(1/m[j][j])
    for(let i=j+1;i<n;i++)m[i][j]*=factor
  }
  const result=m.map(()=>new Float32Array(n)),column=new Float32Array(n)
  for(let j=0;j<n;j++){
    column.fill(0);column[j]=1
    for(let i=0;i<n;i++){
      const k=permute[i]
      let sum=column[k]
      column[k]=column[i]
      for(let t=0;t<i;t++)sum=f(sum-m[i][t]*column[t])
      column[i]=sum
    }
    for(let i=n-1;i>=0;i--){
      let sum=column[i]
      for(let t=i+1;t<n;t++)sum=f(sum-m[i][t]*column[t])
      result[i][j]=column[i]=f(sum/m[i][i])
    }
  }
  return result
}

// The Gaussian drivers remove axial twist from the quaternion before measuring
// the angular distance. Half-finger drivers use a linear kernel on the unwrapped
// local Z rotation. The neutral target (control zero) carries no deformation.
function project(q,axis,out){
  if(axis===2){
    const z=f(q.z),w=f(q.w),norm=f(Math.sqrt(f(z*z+f(w*w))))
    if(norm<1e-12)return 0
    const pi=f(Math.PI),a=2*f(Math.atan2(f(z/norm),f(w/norm)))
    return a>pi?f(a-2*pi):a< -pi?f(a+2*pi):a
  }
  // Native target and input projections are Float32. Even the distance from
  // a target to itself can be nonzero after projection. Normalizing here would
  // change the diagonal of the interpolation matrix at near-aligned poses.
  const x=f(q.x),y=f(q.y),z=f(q.z),w=f(q.w)
  const c=f(Math.sqrt(f(x*x+f(w*w))))
  if(c<1e-12)return out.set(0,y,z,w).normalize()
  return out.set(0,f(f(w*y-f(x*z))/c),f(f(w*z+f(x*y))/c),c)
}
function swingKernel(a,b,radius){
  const d=f(f(f(a.y*b.y)+a.z*b.z)+a.w*b.w)
  const angle=f(Math.acos(Math.min(1,f(2*f(d*d)-1))))
  const r=f(radius)
  return f(Math.exp(f(-angle/f(r*r))))
}
function driverSolver([joint,radius,cut,normalize,axis,poses,quats]){
  const targets=poses.map((_,i)=>project(new Quaternion().fromArray(quats,4*i),axis,new Quaternion()))
  radius=f(f(radius*180/Math.PI)*f(Math.PI/180))
  const kernel=axis===2?(a,b)=>Math.max(0,f(1-f(Math.abs(f(a-b))/radius))):
    (a,b)=>swingKernel(a,b,radius)
  const coefficients=inverse(targets.map(a=>targets.map(b=>kernel(a,b))))
  const v=new Float64Array(poses.length),w=new Float64Array(poses.length)
  const current=new Quaternion()
  return function evaluate(q,weights){
    const input=project(q[joint],axis,current)
    for(let i=0;i<poses.length;i++)v[i]=kernel(input,targets[i])
    let total=0
    for(let i=0;i<poses.length;i++){
      let x=0
      for(let k=0;k<poses.length;k++)x=f(x+coefficients[i][k]*v[k])
      w[i]=Math.min(1,Math.max(0,x))
      total=f(total+w[i])
    }
    const scale=total>0&&(normalize||total>1)?f(1/total):1
    for(let i=1;i<poses.length;i++){
      const value=f(w[i]*scale)
      if(value>cut)weights[poses[i]]=value
    }
  }
}
const standardSolvers=drivers.map(driverSolver)
const original={...standard,solvers:standardSolvers,rows,columns}

export function createCorrectives(imported){
  // Posed files carry their own solver centers and joint columns, including
  // formerly empty entries. Do not share their mutable work with the main rig.
  const {rows,columns,linearRows,rotationColumns,solvers}=imported?
    {...imported,...groupColumns(imported.rows,imported.columns),solvers:imported.drivers.map(driverSolver)}:original
  const weights=new Float64Array(215),values=imported?.values??new Float64Array(count)
  const controls=predictor&&new Float64Array(16)
  const prior=new Float64Array(15).fill(NaN)
  const neutral=new Float32Array(15)
  const invTwist=new Quaternion(),invSwing=new Quaternion(),euler=new Euler(0,0,0,'ZYX')
  const corrective=rotationColumns.map(()=>new Quaternion())
  const scaled=new Quaternion()
  const driven=setups.flatMap(([,r])=>[...(r.twist?.[0]||[]),...(r.swing?.[0]||[])])
  function rotations(d,q){
    for(let i=0,k=0;i<q.length;i++,k+=9){
      q[i].setFromEuler(euler.set(d[k+3],d[k+4],d[k+5],'ZYX'))
    }
  }
  let balanced=null
  function update(globals,rig){
    if(imported&&balanced!==null)return
    let dirty=balanced!==rig
    balanced=imported?true:rig
    for(let j=0;j<15;j++)if(globals[j]!==prior[j]){dirty=true;break}
    if(!dirty)return
    prior.set(globals)
    if(!imported&&predictor){
      controls[0]=1
      controls.set(globals,1)
      predict(predictor,controls,values)
    }else if(!imported)for(let i=0,k=0;i<count;i++,k+=16){
      let value=basis[k]
      for(let j=0;j<15;j++)value+=basis[k+j+1]*globals[j]
      values[i]=value
    }
    if(rig&&!imported)balanceShoulders(rig,rows,columns,values)
    for(let i=0;i<rotationColumns.length;i++){
      const [,,x,y,z]=rotationColumns[i]
      corrective[i].setFromEuler(euler.set(x<0?0:values[x],y<0?0:values[y],z<0?0:values[z],'ZYX'))
    }
  }
  function evaluate(d,q,globals=neutral,enabled=true,rig=null){
    rotations(d,q)
    apply(d,q,globals,enabled,rig)
    // Twist and swing helpers receive a generated rotation. Keep a manual
    // rotation on those joints additive to the generated one.
    for(const j of driven){
      const k=j*9+3
      if(d[k]||d[k+1]||d[k+2])q[j].multiply(scaled.setFromEuler(euler.set(d[k],d[k+1],d[k+2],'ZYX')))
    }
  }
  function apply(d,q,globals=neutral,enabled=true,rig=null){
    weights.fill(0)
    if(enabled){
      update(globals??neutral,rig)
      for(const solve of solvers)solve(q,weights)
      for(let k=0;k<linearRows.length;k++){
        const i=linearRows[k]
        d[rows[i]]+=weights[columns[i]]*values[i]
      }
      // The native solver interpolates each corrective with the nearest
      // identity quaternion, normalizes it and pre-multiplies in order.
      for(let i=0;i<rotationColumns.length;i++){
        const [joint,control]=rotationColumns[i],w=weights[control]
        if(!w)continue
        const r=corrective[i]
        scaled.set(w*r.x,w*r.y,w*r.z,w*r.w+(r.w<0?w-1:1-w)).normalize()
        q[joint].premultiply(scaled)
      }
    }
    // The main segments already inherit twist. Their corrective roots remove
    // it and half the swing. Distal twist segments inherit a fraction of the
    // wrist or ankle twist instead.
    for(const [joint,{swing,twist}] of setups){
      const input=q[joint]
      invTwist.set(input.x,0,0,input.w).normalize()
      if(swing){
        invTwist.conjugate()
        invSwing.copy(input).multiply(invTwist).conjugate()
        for(let i=0;i<swing[0].length;i++){
          q[swing[0][i]].copy(invSwing).slerp(identity,swing[1][i]).premultiply(invTwist)
        }
      }
      if(twist){
        for(let i=0;i<twist[0].length;i++){
          q[twist[0][i]].copy(invTwist).slerp(identity,twist[1][i])
        }
      }
    }
  }
  return {evaluate,apply,weights}
}
