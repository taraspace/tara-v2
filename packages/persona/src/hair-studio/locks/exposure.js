import {N} from '../curves.js'
import {viewDirections,resolution,blockSize as step,blocksPerFiber as blocks} from './view-bins.js'

// Each bit in the direction bake describes four consecutive segments,
// starting at the root. The last block contains the last three segments.
const referenceRadius=.0000819

function smooth(a,b,x){
  const t=Math.min(1,Math.max(0,(x-a)/(b-a)))
  return t*t*(3-2*t)
}

// A continuous transition in dense regions, stable for a given fiber.
// Keep the same priority for every block and every view of that fiber.
function priority(i){
  let k=Math.imul(i+32,0x9e3779b1)
  k=Math.imul(k^(k>>>16),0x85ebca77)
  return ((k^(k>>>13))>>>0)/4294967296
}

// The renderer unions up to three directions. Share the priority of a
// fiber across those directions to keep that union small. The limit is a
// ceiling, not a quota. Small grooms retain all their isolated strands.
const sectionFraction=.12
const bins=1024

// True support uses the projected line length, independent of tip taper.
// Otherwise every tapered end looks like an isolated hair, even inside a
// dense curtain. Weight transitions next to empty space above the rest.
function grade(field,edge,size){
  for(let q=size;q<field.length-size;q++){
    const mass=field[q]
    if(!mass){edge[q]=0;continue}
    const neighbor=Math.min(field[q-1],field[q+1],field[q-size],field[q+size])
    const contour=1-smooth(.03,.64,neighbor)
    const sparse=1-smooth(.10,1.25,mass)
    edge[q]=Math.max(.56*sparse,contour*(.43+.57*sparse))
  }
}

export function exposureClassifier(input,rig,fiberLocks){
  const {ids,out:p,inner}=input
  const count=ids.length,points=count*N,sections=count*blocks
  if(p.length!==3*points||fiberLocks.length!==count)throw Error('Invalid exposure paths')
  const px=new Float32Array(points),py=new Float32Array(points),pz=new Float32Array(points)
  const invR=new Float32Array(points),facing=new Float32Array(points)
  const priorities=new Float32Array(count)
  const scores=new Uint16Array(sections),histogram=new Uint32Array(bins)
  const limit=Math.max(1024,Math.round(sectionFraction*sections))
  let extent2=0
  for(let i=0;i<count;i++){
    if(fiberLocks[i]>=rig.parent.length)throw Error('Invalid exposure lock')
    priorities[i]=(.28+.72*priority(i))*(inner?.[i] ? .73 : 1)
  }
  for(let i=0,k=0;i<points;i++,k+=3){
    const x=p[k],y=p[k+1]-1.5,z=p[k+2]-.01
    const dy=Math.max(0,y-.11)
    invR[i]=1/Math.sqrt(Math.max(.0001,x*x+dy*dy+z*z))
    extent2=Math.max(extent2,x*x+y*y+z*z)
  }
  // Reserve one clear pixel beyond every possible projection. For very
  // long hair coarsen the grid to put an upper bound on scratch storage.
  const extent=Math.sqrt(extent2)
  const cell=Math.max(.0021,extent/765)
  const size=2*(Math.ceil(extent/cell)+3),center=size/2
  const total=new Float32Array(size*size),front=new Float32Array(total.length)
  const depth=new Float32Array(total.length)
  const edge=new Float32Array(total.length),frontEdge=new Float32Array(total.length)
  const bounds=new Float32Array(4*size),extrema=new Int32Array(4*size)

  // A single 4-span section may touch a silhouette for only a fraction of
  // its length. Keep that excursion even if the rest of the lock is dense.
  function importance(start,end,root){
    let best=0
    for(let k=start+1;k<=end;k++){
      const side=facing[k]
      const field=side>.05?front:total,rim=side>.05?frontEdge:edge
      const height=p[k*3+1]
      const collar=height<1.53&&height>1.28
      // Look for an exposed root beside an actual gap. This follows an
      // asymmetric part or hairline without assuming a fixed part plane.
      const hairline=root&&k<=start+2&&side>0
      for(let u=.25;u<1;u+=.5){
        const x=px[k]*u+px[k-1]*(1-u),y=py[k]*u+py[k-1]*(1-u)
        const q=(x|0)+(y|0)*size
        const z=pz[k]*u+pz[k-1]*(1-u)
        const behind=depth[q]-z
        const mass=field[q]
        let score=mass?rim[q]:1
        const tip=k%N===N-1
        if((hairline||tip)&&behind<.009){
          const gap=Math.min(field[q-2],field[q+2],field[q-2*size],field[q+2*size])
          score=Math.max(score,(hairline ? .49 : .46)*(1-smooth(.15,1.1,gap)))
        }
        if(collar)score=Math.max(score,.37*(1-smooth(.5,2.5,mass)))
        // The sheet nearest the eye carries individual highlights even
        // where the projected density is high. Keep the same strand
        // priority across its visible length so the highlights flow.
        if(side>-.05&&behind<.006)
          score=Math.max(score,.43*(1-smooth(.0006,.006,behind)))
        // Prefer the outermost layer. Sampling an occluded point should
        // not open a whole section simply because its own layer is thin.
        if(behind>.004)score*=1-.95*smooth(.004,.025,behind)
        if(side<-.15&&k%N<8)score*=.12
        if(score>best)best=score
      }
    }
    return best
  }

  return function classify(right,up,view,out){
    if(out.length!==sections)throw Error('Wrong exposure block count')
    total.fill(0);front.fill(0);depth.fill(-Infinity)
    bounds.fill(-Infinity);extrema.fill(-1)
    const [rx,ry,rz]=right,[ux,uy,uz]=up,[vx,vy,vz]=view
    const width=2*referenceRadius/cell
    for(let i=0,k=0;i<count;i++)for(let j=0;j<N;j++,k++){
      const x=p[k*3],y=p[k*3+1]-1.5,z=p[k*3+2]-.01
      const u=px[k]=(rx*x+ry*y+rz*z)/cell+center
      const v=py[k]=(ux*x+uy*y+uz*z)/cell+center
      const d=pz[k]=vx*x+vy*y+vz*z
      const f=facing[k]=(vx*x+vy*Math.max(0,y-.11)+vz*z)*invR[k]
      // Preserve real outer knots, including free tips and individual
      // flyaways. Just one extremum per side of each row/column survives
      // here, even if thousands of hairs meet at the same cut line.
      const row=(v|0)*2,col=(u|0)*2+size*2
      const id=i*blocks+Math.floor(Math.max(0,j-1)/step)
      if(u>bounds[row]){bounds[row]=u;extrema[row]=id}
      if(-u>bounds[row+1]){bounds[row+1]=-u;extrema[row+1]=id}
      if(v>bounds[col]){bounds[col]=v;extrema[col]=id}
      if(-v>bounds[col+1]){bounds[col+1]=-v;extrema[col+1]=id}
      if(j){
        const dx=u-px[k-1],dy=v-py[k-1],length=Math.sqrt(dx*dx+dy*dy)
        const n=Math.max(1,Math.ceil(length*1.3))
        const mass=length*width/n
        const ax=dx/n,ay=dy/n,az=(d-pz[k-1])/n
        for(let t=.5;t<n;t++){
          const q=((u-ax*t)|0)+((v-ay*t)|0)*size
          total[q]+=mass
          if(f>0)front[q]+=mass
          if(d-az*t>depth[q])depth[q]=d-az*t
        }
      }
    }
    grade(total,edge,size)
    grade(front,frontEdge,size)
    out.fill(0)
    for(let i=0;i<extrema.length;i++)if(extrema[i]>=0)out[extrema[i]]=1
    histogram.fill(0)
    for(let i=0,b=0;i<count;i++){
      const start=i*N,last=start+N-1
      for(let k=start;k<last;k+=step){
        const value=importance(k,Math.min(last,k+step),k===start)
        const score=out[b]?bins-1:Math.round(value*priorities[i]*(bins-2))
        histogram[score]++
        scores[b++]=score
      }
    }
    // Bounded counting selection. No per-direction allocations or sort.
    // Break threshold ties in stable dense fiber order.
    let threshold=bins-1,remaining=limit
    while(threshold>0&&histogram[threshold]<remaining)remaining-=histogram[threshold--]
    for(let i=0;i<sections;i++){
      const score=scores[i]
      if(score&&score===threshold&&remaining>0){
        out[i]=1
        remaining--
      }else out[i]=score>threshold?1:0
    }
  }
}

// Store the angular occupancy once per fitted groom. No grids, full fiber
// projection, or camera-specific bake are needed during playback.
export function bakeExposure(input,rig,fiberLocks,progress=()=>{}){
  const directions=viewDirections(),views=directions.length/3
  const classify=exposureClassifier(input,rig,fiberLocks)
  const flags=new Uint8Array(input.ids.length*blocks)
  const words=Math.ceil(flags.length/32),masks=new Uint32Array(views*words)
  for(let i=0;i<views;i++){
    const view=directions.subarray(i*3,i*3+3)
    const [x,y,z]=view,h=Math.hypot(x,z)
    const right=h?[z/h,0,-x/h]:[1,0,0]
    const up=[y*right[2],z*right[0]-x*right[2],-y*right[0]]
    classify(right,up,view,flags)
    for(let k=0;k<flags.length;k++)masks[i*words+(k>>>5)]|=flags[k]<<(k&31)
    progress((i+1)/views)
  }
  return {resolution,blockSize:step,blocksPerFiber:blocks,directions,masks}
}
