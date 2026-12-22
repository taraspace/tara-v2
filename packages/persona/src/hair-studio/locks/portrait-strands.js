import {Vector3} from 'three'
import {N,stride} from '../curves.js'
import {blockSize,blocksPerFiber,fiberSeed,validExposure} from './view-bins.js'

const end=N-1
const {abs,max,min,sqrt}=Math
function smooth(a,b,x){
  const t=max(0,min(1,(x-a)/(b-a)))
  return t*t*(3-2*t)
}

// Score the actual finished curves. Keep a broad distribution of highlights
// around the head, with extra samples at the part, temples and cheek line.
// Each fiber can win one continuous stroke, never overlapping copies.
function candidates({rig:{frames},fiberLocks,exposure},{out,ids,inner}){
  const words=Math.ceil(ids.length*blocksPerFiber/32)
  const angular=validExposure(exposure,ids.length)
  const directions=angular?exposure.directions:null,views=angular?directions.length/3:0
  const bins=[[],[],[],[]],scores=new Float32Array(blocksPerFiber)
  for(let i=0;i<ids.length;i++){
    const lock=fiberLocks[i],base=i*stride
    let peak=0,best=0,total=0,open=0
    for(let b=0;b<blocksPerFiber;b++){
      const section=i*blocksPerFiber+b,bit=1<<(section&31)
      let seen=0,front=0
      for(let v=0,w=section>>>5;v<views;v++,w+=words){
        if(!(exposure.masks[w]&bit))continue
        seen++
        front+=max(0,directions[3*v+2])
      }
      if(seen)open++
      const j=min(end,b*blockSize+2),p=base+3*j,q=lock*stride+3*j
      const x=out[p],y=out[p+1],z=out[p+2]
      const c=frames.centers,n=frames.normals,f=frames.binormals
      const dx=x-c[q],dy=y-c[q+1],dz=z-c[q+2]
      const r=frames.coreRadii??frames.radii,k=2*(lock*N+j)
      const across=abs(dx*n[q]+dy*n[q+1]+dz*n[q+2])/max(.0004,r[k])
      const raised=abs(dx*f[q]+dy*f[q+1]+dz*f[q+2])/max(.0004,r[k+1])
      const rim=min(1.4,max(across,raised))
      const part=b===0&&y>1.657&&abs(x)<.024
      const temple=z>.018&&abs(abs(x)-.076)<.026&&y>1.5&&y<1.64
      const cheek=z>.057&&y>1.465&&y<1.644&&abs(x)<.127
      const focus=1+(part?.42:0)+(temple?.43:0)+(cheek?.34:0)+(z>.06?.13:0)
      const light=views?sqrt((seen+front*.95)/views):.48
      const score=(.13+light)*(.82+.28*rim)*focus
      if(score>peak){peak=score;best=b}
      scores[b]=score
      total+=score
    }
    if(angular&&!open)continue
    // Reserve a pool of unbroken fibers for the outer contour. Work on
    // shorter strokes elsewhere so buried roots don't spend the budget.
    const seed=fiberSeed(i+193)
    const category=(!angular||open>=4)&&seed<.28?3:best===0?0:best===blocksPerFiber-1?2:1
    const score=(peak+.35*total/blocksPerFiber)*(inner?.[i] ? .74 : 1)*(.81+.38*fiberSeed(i+25))
    let a=0,b=end
    if(category!==3){
      const first=best*blockSize
      const left=best&&scores[best-1]>.62*peak?4:2
      const right=scores[best+1]>.62*peak?4:2
      a=max(0,first-left);b=min(end,first+blockSize+right)
      if(a<3)a=0
      if(end-b<3)b=end
    }
    bins[category].push({i,lock,score,a,b})
  }
  // Spread the first pass over different locks before adding highlights
  // to dense clumps. Fixed tie-breaking keeps exports byte reproducible.
  for(const list of bins){
    list.sort((a,b)=>b.score-a.score||a.i-b.i)
    const counts=new Map()
    for(const item of list){
      const n=counts.get(item.lock)??0
      item.score/=sqrt(1+.44*n)
      counts.set(item.lock,n+1)
    }
    list.sort((a,b)=>b.score-a.score||a.i-b.i)
  }
  return bins
}

// Remove a station only when its actual spatial error stays small. Even a
// ruler-straight stroke needs intermediate bindings to bend in animation.
function sample(out,base,a,b,arc){
  arc[0]=0
  const nodes=[]
  for(let j=0;j<N;j++){
    const k=base+3*j
    if(j)arc[j]=arc[j-1]+Math.hypot(out[k]-out[k-3],out[k+1]-out[k-2],out[k+2]-out[k-1])
    if(j<a||j>b)continue
    if(!nodes.length||arc[j]-arc[nodes.at(-1)]>.00001)nodes.push(j)
    else if(j===end)nodes[nodes.length-1]=j
  }
  if(nodes.length<2||arc[b]-arc[a]<.0001)return []
  const result=[nodes[0]]
  function refine(lo,hi){
    const from=nodes[lo],to=nodes[hi],p=base+from*3,q=base+to*3
    const d=arc[to]-arc[from]
    let split=0,worst=0
    for(let m=lo+1;m<hi;m++){
      const j=nodes[m],k=base+j*3,t=(arc[j]-arc[from])/d
      let error=0
      for(let c=0;c<3;c++){
        const delta=out[p+c]+t*(out[q+c]-out[p+c])-out[k+c]
        error+=delta*delta
      }
      if(error>worst){worst=error;split=m}
    }
    if(hi-lo>1&&(hi-lo>3||worst>.00038**2)){
      if(worst<=.00038**2)split=(lo+hi)>>1
      refine(lo,split);refine(split,hi)
    }else result.push(to)
  }
  refine(0,nodes.length-1)
  return result
}

export function portraitStrands(bake,fibers,{vertexBudget=28000,radius=.0001,guideWidths}={}){
  if(!Number.isInteger(vertexBudget)||vertexBudget<0||vertexBudget>65535||
     !Number.isFinite(radius)||radius<=0)throw Error('Invalid portrait strand budget or radius')
  const {out,ids}=fibers
  if(out.length!==ids.length*stride||bake.fiberLocks.length!==ids.length||ids.length>65535)
    throw Error('Invalid portrait strand bindings')
  const positions=[],normals=[],tangents=[],indices=[],uv=[],weights=[],lockIds=[],stations=[],fiberIds=[]
  const bins=candidates(bake,fibers),whole=ids.length*2*N<=vertexBudget
  const spent=[0,0,0,0],share=[.24,.28,.23,.25],cursor=[0,0,0,0]
  const arc=new Float64Array(N)
  const t=new Vector3(),p=new Vector3(),q=new Vector3(),n=new Vector3()
  const width=new Vector3(),prior=new Vector3()
  let count=0
  while(lockIds.length+4<=vertexBudget){
    let pool=-1,load=Infinity
    for(let i=0;i<4;i++)if(cursor[i]<bins[i].length&&spent[i]/share[i]<load){
      pool=i;load=spent[i]/share[i]
    }
    if(pool<0)break
    const item=bins[pool][cursor[pool]++],{i,lock}=item,base=i*stride
    const a=whole?0:item.a,b=whole?end:item.b
    const nodes=sample(out,base,a,b,arc)
    if(!nodes.length||a>0&&nodes.length===2||nodes.length*2+lockIds.length>vertexBudget)continue
    count++;spent[pool]+=nodes.length*2
    const r=radius*(.84+.32*fiberSeed(i+1297))*((guideWidths?.[ids[i]]??100)*.01)
    const roll=2*fiberSeed(i+6407)-1
    const start=arc[nodes[0]],length=arc[nodes.at(-1)]-start
    for(let k=0;k<nodes.length;k++){
      const j=nodes[k],s=base+j*3
      p.fromArray(out,s)
      const prev=base+3*nodes[max(0,k-1)],next=base+3*nodes[min(nodes.length-1,k+1)]
      t.fromArray(out,next).sub(q.fromArray(out,prev))
      if(t.lengthSq()<1e-12)t.fromArray(out,next).sub(p)
      t.normalize()
      // V follows the fiber. The positive U axis crossed with V gives
      // the outward face. Keep sign continuity through curls and bends.
      n.set(p.x,max(0,p.y-1.61),p.z-.01).normalize()
      // A set of precisely radial strips disappears together at the
      // silhouette. Stagger their roll, fixed per fiber, to keep an edge
      // in both front and profile views without inflating strand radius.
      const bias=(1-smooth(0,.55,abs(n.z)))*.46
      n.z+=roll*bias
      width.crossVectors(t,n)
      if(width.lengthSq()<1e-6)width.fromArray(bake.rig.frames.normals,lock*stride+j*3)
      width.addScaledVector(t,-t.dot(width))
      if(width.lengthSq()<1e-8)width.crossVectors(t,abs(t.y)<.8?q.set(0,1,0):q.set(1,0,0))
      width.normalize()
      if(k){
        prior.addScaledVector(t,-t.dot(prior))
        if(width.dot(prior)<0)width.negate()
        width.addScaledVector(prior,.55).normalize()
      }
      prior.copy(width)
      n.crossVectors(width,t).normalize()
      const v=arc[j]/arc[end],u=(arc[j]-start)/length
      const fadeIn=start===0?.56+.44*smooth(0,.08,v):smooth(0,.21,u)
      const fadeOut=b===end?1-smooth(.73,1,v):1-smooth(.74,1,u)
      const fade=fadeIn*fadeOut,w=r*(.055+.945*fade)
      const row=lockIds.length
      for(let side=0;side<2;side++){
        q.copy(p).addScaledVector(width,side?w:-w)
        positions.push(q.x,q.y,q.z);normals.push(n.x,n.y,n.z);tangents.push(width.x,width.y,width.z)
        uv.push(side,v);lockIds.push(lock);stations.push(j);fiberIds.push(i);weights.push(fade)
      }
      if(k)indices.push(row-2,row-1,row,row,row-1,row+1)
    }
  }
  return {positions:Float32Array.from(positions),normals:Float32Array.from(normals),
    tangents:Float32Array.from(tangents),indices:Uint16Array.from(indices),uv:Float32Array.from(uv),
    lockIds:Uint16Array.from(lockIds),stations:Float32Array.from(stations),
    fiberIds:Uint16Array.from(fiberIds),weights:Float32Array.from(weights),count}
}
