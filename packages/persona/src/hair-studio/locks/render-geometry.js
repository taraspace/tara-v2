import * as T from 'three'
import {N,stride,accentMask} from '../curves.js'
import {guideRootLengths,lockRootLengths,packDye} from '../root-pigment.js'
import {packLockWidth} from '../guide-width.js'
import {localOffset} from './frames.js'
import {chordLength} from './support.js'
import {fiberSeed} from './view-bins.js'
export {fiberSeed} from './view-bins.js'

// Deterministic for a settled groom. Sample the outer detail first,
// but include a stable representative of every lock before filling the rest.
export function detailOrder({fiberLocks,rig:{frames,parent}},{ids,inner,out}){
  const scores=new Float32Array(ids.length)
  const best=new Int32Array(parent.length).fill(-1)
  for(let i=0;i<ids.length;i++){
    const lock=fiberLocks[i],root=i*stride
    // Protect separated tips, the part and the face-framing fringe. The
    // real fibers supply fine edges where an atlas looks most planar.
    const k=root+stride-3,q=(lock+1)*stride-3
    const tip=Math.hypot(out[k]-frames.centers[q],out[k+1]-frames.centers[q+1],out[k+2]-frames.centers[q+2])
    const fringe=out[k+2]>.067&&out[k+1]>1.485
    const brow=out[root+23]>.064&&Math.abs(out[root+21])<.077
    const part=Math.abs(out[root])<.018&&out[root+1]>1.685
    let temple=false
    for(let p=root+9;p<=k;p+=3){
      if(out[p+1]<1.536)break
      if(out[p+1]<1.605&&Math.abs(Math.abs(out[p])-.076)<.014&&out[p+2]>.019){
        temple=true;break
      }
    }
    scores[i]=fiberSeed(i)*.68+(inner?.[i]?0:.24)+Math.min(.15,tip*6)+(fringe?.23:0)+(part?.11:0)+(brow?.17:0)+(temple?.23:0)
    if(best[lock]===-1||scores[i]>scores[best[lock]])best[lock]=i
  }
  for(const i of best)if(i>=0)scores[i]+=2
  const order=Uint16Array.from(ids,(_,i)=>i)
  order.sort((a,b)=>scores[b]-scores[a]||a-b)
  return order.slice(0,Math.min(ids.length,8000))
}

// Pick the most exposed long span once in the settled groom. Weight by
// distance below the neckline and give the free tip some preference. Keeping
// this index fixed prevents a correction jumping between spans in motion.
export function detailSpan(out,id,contact){
  let best=0,end=0
  for(let j=1,k=id*stride+3;j<N;j++,k+=3){
    const height=.5*(out[k+1]+out[k-2])
    if(height>=1.53)continue
    const dx=out[k]-out[k-3],dy=out[k+1]-out[k-2],dz=out[k+2]-out[k-1]
    const length2=dx*dx+dy*dy+dz*dz
    let score=length2*Math.min(1,(1.53-height)/.22)*(j===N-1?1.2:1)
    // Long spans approaching a raised shoulder can bridge an entire fold.
    // Use the existing rest field only during binding. Ignore small changes
    // and bound the influence of steep or discontinuous garment edges.
    if(contact?.gap&&length2>=chordLength*chordLength){
      const start=contact.gap(out[k-3],out[k-2],out[k-1])
      const finish=contact.gap(out[k],out[k+1],out[k+2])
      score*=Math.max(1,Math.min(3,(start-finish)/.004))
    }
    if(score>best){best=score;end=j}
  }
  return end
}

// Original centerlines stay at 24 texels per hair. Only during moving
// contact do we submit an additional row, generated in the vertex shader.
export function detailGeometry(bake,fibers,contact){
  const order=detailOrder(bake,fibers),n=order.length
  const path=new Float32Array(Math.ceil(n/4)*4*N*4)
  const span=new Uint8Array(n)
  const bind=new Float32Array(n*2),weight=new Float32Array(n)
  for(let i=0;i<n;i++){
    const id=order[i],lock=bake.fiberLocks[id]
    span[i]=detailSpan(fibers.out,id,contact)
    bind[2*i]=lock;bind[2*i+1]=fiberSeed(id+9847)
    for(let j=0;j<N;j++){
      const k=(i*N+j)*4
      localOffset(bake.rig.frames,lock*N+j,fibers.out,id*stride+j*3,path,k)
      path[k+3]=j
    }
  }
  const texture=new T.DataTexture(path,N*4,Math.ceil(n/4),T.RGBAFormat,T.FloatType)
  texture.needsUpdate=true
  const geometry=new T.InstancedBufferGeometry(),indices=[]
  for(let j=1;j<=N;j++){
    const b=2*j
    indices.push(b-2,b-1,b,b-1,b+1,b)
  }
  geometry.setIndex(indices)
  geometry.setDrawRange(0,6*(N-1))
  geometry.setAttribute('position',new T.BufferAttribute(new Float32Array(2*(N+1)*3),3))
  geometry.setAttribute('detail',new T.InstancedBufferAttribute(bind,2))
  geometry.setAttribute('spanEnd',new T.InstancedBufferAttribute(span,1))
  geometry.setAttribute('dyeWeight',new T.InstancedBufferAttribute(weight,1))
  geometry.instanceCount=n
  return {geometry,texture,order,hasSpans:span.some(Boolean)}
}

// Store neighboring samples, including the station index, on each rail.
// The vertex shader reconstructs the post-contact tangent along that rail.
export function cardGeometry({cards,rig:{frames}}){
  const {positions,indices,uv,lockIds,stations}=cards
  const n=lockIds.length,geometry=new T.BufferGeometry()
  const path=new Float32Array(n*4),prev=path.slice(),next=path.slice(),rail=new Float32Array(n*3)
  const strip=new Float32Array(n*3)
  for(let i=0;i<n;i++){
    localOffset(frames,lockIds[i]*N+stations[i],positions,i*3,path,4*i)
    path[4*i+3]=stations[i]
  }
  // Rows may have two or three rails and actively selected station indices.
  for(const {first,count,columns,tile} of cards.cards){
    let width=0
    for(let i=first;i<first+count;i+=columns){
      const left=4*i,right=4*(i+columns-1)
      for(let k=i;k<i+columns;k++){
        const p=i===first?k:k-columns,q=i+columns>=first+count?k:k+columns
        for(let d=0;d<4;d++){
          prev[4*k+d]=path[4*p+d];next[4*k+d]=path[4*q+d]
          if(d<3)rail[3*k+d]=path[right+d]-path[left+d]
        }
      }
      width+=Math.hypot(rail[3*i],rail[3*i+1],rail[3*i+2])
    }
    // Hold frequency constant along the whole ribbon, including through
    // bends. Otherwise the fine grain swims across the lock as it tapers.
    const frequency=Math.min(120,Math.max(3,width*columns/count/.00032))
    for(let k=first;k<first+count;k++){
      strip[3*k]=((k-first)%columns)/(columns-1)
      strip[3*k+1]=frequency
      strip[3*k+2]=T.MathUtils.clamp((uv[2*k+1]*tile.size-tile.y)/tile.h,0,1)
    }
  }
  geometry.setAttribute('position',new T.BufferAttribute(positions,3))
  geometry.setAttribute('uv',new T.BufferAttribute(uv,2))
  geometry.setAttribute('lockId',new T.BufferAttribute(lockIds,1))
  geometry.setAttribute('path',new T.BufferAttribute(path,4))
  geometry.setAttribute('prevPath',new T.BufferAttribute(prev,4))
  geometry.setAttribute('nextPath',new T.BufferAttribute(next,4))
  geometry.setAttribute('rail',new T.BufferAttribute(rail,3))
  geometry.setAttribute('strip',new T.BufferAttribute(strip,3))
  geometry.setAttribute('dyeWeight',new T.BufferAttribute(new Float32Array(n),1))
  geometry.setIndex(new T.BufferAttribute(indices.slice(),1).setUsage(T.DynamicDrawUsage))
  return geometry
}

export function dyeBindings(bake,fibers,card,details){
  // A single guide can contribute to several locks. Average the painted
  // weights for the coverage layer and keep exact IDs on the detail layer.
  const {fiberLocks,rig:{parent},cards:{lockIds}}=bake
  const counts=new Uint32Array(parent.length),sum=new Float32Array(parent.length)
  for(const id of fiberLocks)counts[id]++
  let previous=null,previousRoots,previousWidths
  return s=>{
    // Width affects the individual fine hairs. The coverage cards and
    // shadow mesh keep their independent fill, just like global width.
    const widths=s.guideWidths
    if(widths?!previousWidths||widths.some((v,i)=>v!==previousWidths[i]):previousWidths){
      const map=details.maps?.fiberInfo,binding=map??details.geometry.attributes.detail
      const data=map?map.image.data:binding.array
      for(let i=0;i<(details.order?.length??fiberLocks.length);i++){
        const id=details.order?.[i]??i
        data[i*(map?4:2)]=packLockWidth(fiberLocks[id],widths?.[fibers.ids[id]])
      }
      binding.needsUpdate=true
      previousWidths=widths?.slice()
    }
    const weights=accentMask(s),roots=guideRootLengths(s)
    const sameRoots=roots?previousRoots&&roots.every((v,i)=>previousRoots[i]===v):!previousRoots
    if(sameRoots&&previous&&weights.every((v,i)=>previous[i]===v))return
    previous=weights;previousRoots=roots;sum.fill(0)
    const lengths=lockRootLengths(bake,fibers,roots)
    for(let i=0;i<fiberLocks.length;i++)sum[fiberLocks[i]]+=weights[fibers.ids[i]]
    for(let i=0;i<sum.length;i++)sum[i]=packDye(sum[i]/(counts[i]||1),lengths?.[i])
    const a=card.attributes.dyeWeight,b=details.geometry.attributes.dyeWeight
    for(let i=0;i<a.count;i++)a.array[i]=sum[lockIds[i]]
    a.needsUpdate=true
    const fine=roots?weights.map((w,i)=>packDye(w,roots[i])):weights
    if(details.updateDye)return details.updateDye(fine)
    for(let i=0;i<b.count;i++)b.array[i]=fine[fibers.ids[details.order[i]]]
    b.needsUpdate=true
  }
}

// Only reorder the index stream when the camera or deformation changes
// relative depths. The coverage core, shadow and fringe share one geometry.
export function depthOrder(cards,geometry){
  const groups=cards.cards,index=geometry.index
  const order=Uint32Array.from(groups,(_,i)=>i),last=order.slice()
  const depths=new Float32Array(groups.length)
  const camera=new T.Matrix4()
  return (mesh,view,centers)=>{
    const m=camera.multiplyMatrices(view.matrixWorldInverse,mesh.matrixWorld).elements
    for(let i=0;i<groups.length;i++){
      const start=groups[i].lock*stride
      let d=0
      for(let j=3;j<N;j+=5){
        const k=start+j*3
        d+=m[2]*centers[k]+m[6]*centers[k+1]+m[10]*centers[k+2]
      }
      depths[i]=d
    }
    order.sort((a,b)=>depths[a]-depths[b]||a-b)
    if(order.every((v,i)=>v===last[i]))return
    let offset=0
    for(let i=0;i<groups.length;i++){
      const {indexStart,indexCount}=groups[order[i]]
      for(let k=0;k<indexCount;k++)index.array[offset++]=cards.indices[indexStart+k]
    }
    last.set(order);index.needsUpdate=true
  }
}
