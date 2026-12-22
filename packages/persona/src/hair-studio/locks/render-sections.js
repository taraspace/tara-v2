import * as T from 'three'
import {N} from '../curves.js'
import {bindSections} from './section-bindings.js'
import {viewWeights,validExposure,blockSize,blocksPerFiber,fiberSeed} from './view-bins.js'
export {sectionLayout,packedTangent} from './section-bindings.js'

function floatTexture(width,height,rgba=false,data){
  data??=new Float32Array(width*height*(rgba?4:1))
  const texture=new T.DataTexture(data,width,height,rgba?T.RGBAFormat:T.RedFormat,T.FloatType)
  texture.needsUpdate=true
  return texture
}

// The low 20 bits hold a section id and three mask bits (20k x 6 x 8).
// Higher bits choose an interval inside that block. All integers fit exactly
// in a float texture, including the most subdivided case.
export const laneBit=1<<20
export const fadeStart=.23,fadeEnd=.75

// The union changes only on crossing a cell or a fade boundary. Rebuild
// the compact draw list then, and blend only seven combinations between
// boundaries. A texture makes the new list available in this same render
// even if Three already uploaded the geometry while traversing the scene.
export function sectionSelection({exposure,fiberLocks,rig},layout){
  if(!validExposure(exposure,fiberLocks.length))throw Error('Invalid fitted exposure masks')
  const {masks}=exposure,locks=rig.parent.length,sections=fiberLocks.length*blocksPerFiber
  const words=Math.ceil(sections/32)
  const drawList=floatTexture(512,Math.ceil((layout?.capacity??sections)/512))
  const represented=floatTexture(blocksPerFiber,locks)
  const instances=drawList.image.data,mass=represented.image.data
  const histogram=new Uint32Array(mass.length*8),counts=new Uint32Array(locks)
  for(const lock of fiberLocks)counts[lock]++
  const ids=new Int16Array(3),weights=new Float32Array(3),influence=new Float32Array(8)
  let lastA=-2,lastB=-2,lastC=-2,lastLevel=-1,lastSupport=false
  let count=0,fibers=0,blocks=0,refined=0

  function union(a,b,c,level,support){
    count=fibers=blocks=refined=0
    histogram.fill(0)
    let previous=-1
    for(let k=0;k<words;k++){
      const p=a<0?0:masks[a*words+k],q=b<0?0:masks[b*words+k],r=c<0?0:masks[c*words+k]
      for(let bits=p|q|r;bits;bits&=bits-1){
        const bit=bits&-bits,section=k*32+31-Math.clz32(bit)
        const fiber=(section/blocksPerFiber)|0
        const mask=((p&bit)?1:0)|((q&bit)?2:0)|((r&bit)?4:0)
        if(previous!==fiber){fibers++;previous=fiber}
        const code=section*8+mask
        blocks++
        if(!level&&layout?.round?.[section]){
          // A Hermite midpoint per span. These slots fit in the two
          // instances already reserved for full-resolution geometry.
          instances[count++]=code+laneBit*7
          instances[count++]=code+laneBit*8
          if(support&&layout.risks[section])refined++
        }else if(support&&layout?.risks[section]){
          // One row per endpoint plus a conditional contact midpoint.
          // Slots 3..6 reserve one or two real spans per instance.
          refined++
          const lanes=level?4:2
          for(let j=0;j<lanes;j++){
            if(lanes===4&&section%blocksPerFiber===blocksPerFiber-1&&j===3)break
            instances[count++]=code+laneBit*(3+j)
          }
        }else if(level&&layout&&(layout.error[section]>level||support&&layout.body[section])){
          // Keep all four spans despite the shorter distant draw range.
          instances[count++]=code+laneBit
          instances[count++]=code+laneBit*2
        }else instances[count++]=code
        const group=fiberLocks[fiber]*blocksPerFiber+section%blocksPerFiber
        histogram[group*8+mask]++
      }
    }
    drawList.needsUpdate=true
  }

  function select(x,y,z,level=0,support=false){
    viewWeights(x,y,z,ids,weights)
    // Use the strongest contribution, not additive transparency. A section
    // visible in two neighboring samples must not appear twice as thick.
    // Normalize to the leading view so it always retains full coverage.
    // Drop near-zero secondary contributions without a hard angular pop.
    const peak=Math.max(weights[0],weights[1],weights[2])
    for(let i=0;i<3;i++){
      weights[i]=T.MathUtils.smoothstep(weights[i]/peak,fadeStart,fadeEnd)
      if(!weights[i])ids[i]=-1
    }
    const a=ids[0],b=ids[1],c=ids[2]
    if(a!==lastA||b!==lastB||c!==lastC||level!==lastLevel||support!==lastSupport){
      union(a,b,c,level,support)
      lastA=a;lastB=b;lastC=c;lastLevel=level;lastSupport=support
    }else if(weights[0]===influence[1]&&weights[1]===influence[2]&&weights[2]===influence[4])return count
    for(let mask=1;mask<=7;mask++)influence[mask]=Math.max(
      mask&1?weights[0]:0,mask&2?weights[1]:0,mask&4?weights[2]:0)
    for(let i=0;i<mass.length;i++){
      let value=0
      for(let mask=1;mask<=7;mask++)value+=histogram[8*i+mask]*influence[mask]
      mass[i]=value/(counts[(i/blocksPerFiber)|0]||1)
    }
    represented.needsUpdate=true
    return count
  }
  return {drawList,represented,influence,select,get fiberCount(){return fibers},
    get blockCount(){return blocks},get bendCount(){return refined}}
}

export function detailSections(bake,fibers,contact,wispStart){
  const {rig,fiberLocks}=bake,n=fiberLocks.length
  const {path,tipLengths,layout}=bake.bindings??bindSections(fibers,rig,fiberLocks,contact)
  const selection=sectionSelection(bake,layout)
  const texture=floatTexture(8*N,Math.ceil(n/8),true,path)
  const fiberInfo=floatTexture(256,Math.ceil(n/256),true)
  const info=fiberInfo.image.data
  for(let i=0;i<n;i++){
    info[i*4]=fiberLocks[i]
    info[i*4+1]=fiberSeed(i+9847)+(fibers.ids[i]>=wispStart?2:0)
    info[i*4+3]=tipLengths[i]
  }
  const geometry=new T.InstancedBufferGeometry(),indices=[]
  for(let j=1;j<=blockSize;j++){
    const b=j*2
    indices.push(b-2,b-1,b,b-1,b+1,b)
  }
  geometry.setIndex(indices)
  geometry.setDrawRange(0,blockSize*6)
  geometry.setAttribute('position',new T.BufferAttribute(new Float32Array(2*(blockSize+1)*3),3))
  geometry.instanceCount=0
  function updateDye(weights){
    for(let i=0;i<n;i++)info[i*4+2]=weights[fibers.ids[i]]
    fiberInfo.needsUpdate=true
  }
  return {geometry,texture,updateDye,selection,step:blockSize,
    maps:{fiberInfo,drawList:selection.drawList,represented:selection.represented}}
}
