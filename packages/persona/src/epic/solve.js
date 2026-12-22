// The measurement Jacobian has at most 30 rows. Use the matrix inversion
// lemma to solve that smaller system, preserving the regularized optimum.
import {clamp} from '../math/mesh.js'

function cholesky(a,b,n) {
  for(let i=0;i<n;i++){
    const ii=i*n
    for(let j=0;j<=i;j++){
      let s=a[ii+j]
      for(let k=0;k<j;k++)s-=a[ii+k]*a[j*n+k]
      a[ii+j]=i===j?Math.sqrt(Math.max(1e-15,s)):s/a[j*n+j]
    }
    for(let j=0;j<i;j++) b[i]-=a[ii+j]*b[j]
    b[i]/=a[ii+i]
  }
  for(let i=n-1;i>=0;i--){
    for(let j=i+1;j<n;j++) b[i]-=a[j*n+i]*b[j]
    b[i]/=a[i*n+i]
  }
  return b
}

function layout(data){
  const {rawNames,globalCount,hierarchy,contours}=data
  const ids=new Map(), regions=new Map()
  const map=Uint16Array.from(rawNames,(name,i)=>{
    const key=name.replace('_r_','_l_')
    if(!ids.has(key))ids.set(key,ids.size)
    const region=name.slice(6,name.lastIndexOf('_'))
    if(!regions.has(region))regions.set(region,new Set())
    regions.get(region).add(ids.get(key))
    return ids.get(key)
  })
  const D=ids.size+globalCount, G=ids.size
  const all=Uint16Array.from({length:D},(_,i)=>i)
  const penalty=new Float64Array(D)
  for(const k of map)penalty[k]++
  penalty.fill(.33*.33,G)
  const stage=new Int16Array(contours.length).fill(-1)
  const steps=hierarchy.map(([measurements,parts],index)=>{
    for(let k=0;k<contours.length;k++)if(measurements.includes(contours[k].name))stage[k]=index
    if(parts.some(p=>!regions.has(p)))return all
    return Uint16Array.from(new Set(parts.flatMap(part=>[...regions.get(part)])))
  })
  // In the source data shoulder height is read-only. The independent
  // extended mode can fit it using the body's vertical channels as well.
  return {D,G,penalty,map,steps,stage,all}
}
function segmentJacobian(data,layout,from,to){
  const {D,G,map}=layout
  const {basisOffsets,basisIds,basis,globalBasis,globalCount,base}=data
  const diff=new Float64Array(D*3)
  let x=0,y=0,z=0
  for(let n=0;n<6;n++){
    const point=n<3?from:to
    const k=n%3,w=(n<3?-1:1)*point[k+3]
    if(w===0)continue
    const v=point[k]
    x+=base[v*3]*w;y+=base[v*3+1]*w;z+=base[v*3+2]*w
    for(let j=basisOffsets[v];j<basisOffsets[v+1];j++){
      const raw=basisIds[j],c=map[raw]*3
      const dx=w*basis[3*j],dy=w*basis[3*j+1],dz=w*basis[3*j+2]
      diff[c]+=dx;diff[c+1]+=dy;diff[c+2]+=dz
      for(let t=0;t<globalCount;t++){
        const h=globalBasis[raw*globalCount+t],g=3*(G+t)
        diff[g]+=h*dx;diff[g+1]+=h*dy;diff[g+2]+=h*dz
      }
    }
  }
  const idx=[],d=[]
  for(let i=0;i<D;i++){
    const q=3*i
    if(diff[q]||diff[q+1]||diff[q+2]){idx.push(i);d.push(diff[q],diff[q+1],diff[q+2])}
  }
  return {x,y,z,idx:Uint16Array.from(idx),d:Float64Array.from(d)}
}
function buildRow(data,layout,k,tape) {
  const {type,weights}=data.contours[k]
  const {map,D,G}=layout
  const j=new Float64Array(D)
  if(type==='Semantic'){
    for(let i=0;i<weights.length;i++){
      j[map[i]]+=weights[i]
      for(let g=0;g<data.globalCount;g++)j[G+g]+=weights[i]*data.globalBasis[i*data.globalCount+g]
    }
    return {k,j,semantic:true}
  }
  const segments=[]
  for(let q=1;q<tape.length;q++)segments.push(segmentJacobian(data,layout,tape[q-1],tape[q]))
  return {k,j,segments,axis:type==='Axis'}
}
function evaluateRow(row,x,J,offset) {
  let value=0
  if(row.semantic){
    const {j}=row
    J.set(j,offset)
    for(let i=0;i<x.length;i++)value+=j[i]*x[i]
  }else {
    J.fill(0,offset,offset+x.length)
    for(const seg of row.segments) {
      const {d,idx}=seg
      let vx=seg.x,vy=seg.y,vz=seg.z
      for(let i=0,q=0;i<idx.length;i++,q+=3){
        const w=x[idx[i]]
        vx+=d[q]*w;vy+=d[q+1]*w;vz+=d[q+2]*w
      }
      if(row.axis){
        value+=vy
        for(let i=0;i<idx.length;i++)J[offset+idx[i]]+=d[3*i+1]
      }else{
        const dist=Math.sqrt(vx*vx+vy*vy+vz*vz)
        if(dist<1e-10)continue
        value+=dist
        vx/=dist;vy/=dist;vz/=dist
        for(let i=0,q=0;i<idx.length;i++,q+=3)J[offset+idx[i]]+=d[q]*vx+d[q+1]*vy+d[q+2]*vz
      }
    }
  }
  return value
}

export function makeFitter(data,reference) {
  const info=layout(data),{D,G,penalty,steps,stage,map}=info
  const {globalBasis,globalCount,rawNames}=data
  const referenceRows=reference.map((t,i)=>buildRow(data,info,i,t))
  function toRaw(x) {
    const raw=new Float64Array(rawNames.length)
    for(let i=0;i<raw.length;i++){
      let v=x[map[i]]
      for(let g=0;g<globalCount;g++)v+=x[G+g]*globalBasis[i*globalCount+g]
      raw[i]=v
    }
    return raw
  }
  const gram=new Float64Array(globalCount*globalCount)
  for(let row=0;row<rawNames.length;row++){
    for(let i=0;i<globalCount;i++)for(let j=0;j<=i;j++)gram[i*globalCount+j]+=globalBasis[row*globalCount+i]*globalBasis[row*globalCount+j]
  }
  function globalFor(raw){
    const proj=new Float64Array(globalCount)
    for(let i=0;i<raw.length;i++)for(let g=0;g<globalCount;g++)proj[g]+=globalBasis[i*globalCount+g]*raw[i]
    return cholesky(gram.slice(),proj,globalCount)
  }
  function fromRaw(raw){
    const x=new Float64Array(D)
    const projection=globalFor(raw)
    x.set(projection,G)
    for(let q=0;q<map.length;q++){
      let r=raw[q]
      for(let g=0;g<globalCount;g++)r-=globalBasis[q*globalCount+g]*projection[g]
      x[map[q]]+=r/penalty[map[q]]
    }
    return x
  }
  function solve(targets,options={}) {
    const {priorWeight=1,semanticWeight=10,samples=reference,initial,prior,iterations=2,extended=false}=options
    const x=initial?Float64Array.from(initial):new Float64Array(D)
    const rows=[]
    for(let i=0;i<data.contours.length;i++){
      if(!Number.isFinite(targets[i])||(!extended&&stage[i]<0))continue
      const row=samples===reference?referenceRows[i]:buildRow(data,info,i,samples[i])
      rows.push({...row,target:targets[i],stage:Math.max(0,stage[i])})
    }
    rows.sort((a,b)=>a.stage-b.stage)
    const n=rows.length
    // Releasing the last pin in a continuous edit still relaxes the shape
    // toward its prior. An ordinary unpinned evaluation keeps its input.
    if(!n&&!options.relaxUnpinned)return {x,raw:toRaw(x)}
    const inv=new Float64Array(D),bias=new Float64Array(D)
    const J=new Float64Array(n*D),rhs=new Float64Array(n),K=new Float64Array(n*n)
    for(let i=0;i<D;i++)inv[i]=1/(penalty[i]*priorWeight+.01)
    function step(active,count) {
      for(let k=0;k<active.length;k++){
        const c=active[k]
        bias[c]=penalty[c]*priorWeight*inv[c]*((prior?.[c]||0)-x[c])
      }
      for(let i=0;i<count;i++){
        const q=i*D
        const row=rows[i]
        let r=row.target-evaluateRow(row,x,J,q)
        for(let k=0;k<active.length;k++){
          const c=active[k]
          r-=J[q+c]*bias[c]
        }
        rhs[i]=r
        // Measurement error covariance plus projected diagonal inverse.
        for(let j=0;j<=i;j++){
          let z=i===j?(row.semantic?1/semanticWeight:1):0
          const t=j*D
          for(let k=0;k<active.length;k++){
            const c=active[k]
            z+=J[q+c]*J[t+c]*inv[c]
          }
          K[i*count+j]=z
        }
      }
      cholesky(K,rhs,count)
      for(let k=0;k<active.length;k++){
        const c=active[k]
        let v=0
        for(let i=0;i<count;i++)v+=J[i*D+c]*rhs[i]
        x[c]+=bias[c]+inv[c]*v
      }
    }
    let count=0
    for(let s=0;s<steps.length;s++){
      while(count<n&&rows[count].stage<=s)count++
      for(let j=0;j<iterations;j++)step(steps[s],count)
    }
    // Optional full coupling refines simultaneous measurement locks while
    // retaining the staged solution for the standard reference mode.
    if(options.polish)for(let j=0;j<options.polish;j++)step(info.all,n)
    const raw=toRaw(x)
    let mean=0,variance=0
    for(const w of raw)mean+=w
    mean/=raw.length
    for(const w of raw)variance+=(w-mean)**2
    const radius=2*Math.sqrt(variance/raw.length)
    for(let i=0;i<raw.length;i++)if(rawNames[i].startsWith('local_groin')||rawNames[i].startsWith('local_pelvis_0'))raw[i]=clamp(raw[i],mean-radius,mean+radius)
    return {x,raw}
  }
  // Fat is a linear score over *both* shape and joint coefficients. Move
  // only paired surface modes, keeping the heel, head and shoulder/neck
  // landmarks fixed. Work in deltas to preserve asymmetric imported priors.
  const surface=new Set()
  for(let k=0;k<data.shapeCount;k++){
    if(!/^local_(foot|head|neck|shoulders)_/.test(rawNames[k]))surface.add(map[k])
  }
  function adjustFat(anchor,target,pins,evaluate){
    // Height, shoulder height and the neck tapes are fixed by the mask.
    // Preserve the other two semantic scores, even when unpinned.
    const tapes=Object.keys(pins).map(Number).filter(k=>k<27&&![0,9,10,22,24].includes(k))
    const ids=[27,28,29,...tapes],n=ids.length
    const gradients=ids.map(()=>new Float64Array(D)),delta=new Float64Array(G)
    const K=new Float64Array(n*n),rhs=new Float64Array(n)
    let state=anchor,bestError=Infinity
    // Minimum-norm update in paired local coordinates. The native sampler
    // can switch triangles as a circumference moves. Correct any remaining
    // error against the actual new tape, preserving the pre-drag fit.
    for(let pass=0;pass<5;pass++){
      rhs[0]=target-state.values[27]
      for(let i=1;i<n;i++)rhs[i]=anchor.values[ids[i]]-state.values[ids[i]]
      if(pass&&rhs.every((r,i)=>Math.abs(r)<(i<3 ? .0001 : .02)))break
      const x=tapes.length?fromRaw(state.raw):null
      for(let i=0;i<n;i++){
        const k=ids[i],g=gradients[i]
        if(i<3)g.set(referenceRows[k].j)
        else evaluateRow(buildRow(data,info,k,state.samples[k]),x,g,0)
        for(let l=0;l<=i;l++){
          // A sampled tape can jump to a different triangle even when the
          // allowed surface modes barely affect it (e.g. Across Shoulder).
          // Dampen tape corrections at 0.5 cm per unit of coefficient change
          // so a weak gradient cannot amplify that jump into a large step.
          let sum=i===l?(i<3?1e-10:.5**2):0
          for(const c of surface)sum+=g[c]*gradients[l][c]/penalty[c]
          K[i*n+l]=sum
        }
      }
      cholesky(K,rhs,n)
      for(const c of surface){
        let step=0
        for(let i=0;i<n;i++)step+=gradients[i][c]*rhs[i]
        delta[c]+=step/penalty[c]
      }
      const next=evaluate(anchor.raw.map((v,k)=>v+delta[map[k]]))
      if(!tapes.length)return next
      const error=tapes.reduce((sum,k)=>sum+(next.values[k]-anchor.values[k])**2,0)
      // The first step applies Fat. Keep subsequent corrections only if the
      // remeasured pins improve. Restore the sampler's continuation state too.
      if(error>=bestError)return evaluate(state.raw)
      state=next
      bestError=error
    }
    return state
  }
  return {solve,adjustFat,toRaw,fromRaw,globalFor,...info}
}
