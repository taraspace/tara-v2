import * as T from 'three'
import {N} from './curves.js'
import {fractions} from './strand-spans.js'
import {groups,firstFiber,spatialBend,movingBudget,swapOrigin,pixelsPerMetre} from './strand-budget.js'
import {scalpOrigin} from './scalp-field.js'

// The first visible frame must also fit, including after a brush stroke.
// Until visibility is available keep every fiber, every other knot and
// both ends. Fit the omitted middle knot as a 3D arch. The importer caps
// density at 20,000, so 12 intervals per fiber fit the moving budget.
export function initialSpans({out,ids}){
  const size=ids.length*Math.ceil((N-1)/2)
  const words=new Uint32Array(2*size),centers=new Float32Array(3*size),ranges=new Uint32Array(groups+1)
  let index=0
  for(let g=0;g<groups;g++){
    ranges[g]=index
    for(let i=firstFiber(g);i<ids.length;i+=groups){
      for(let j=0;j<N-1;){
        const step=j===0?1:2,p=i*N+j,left=3*p,right=left+3*step
        let bend=0
        for(let k=0;k<3;k++){
          const middle=.5*(out[left+k]+out[right+k])
          centers[index*3+k]=middle-scalpOrigin[k]
          const arch=step===2?out[left+3+k]-middle:0
          const value=Math.max(-511,Math.min(511,Math.round(arch*(pixelsPerMetre*511/4))))
          bend=bend<<10|(value&1023)
        }
        words[index*2]=spatialBend|(p<<10)|(step*fractions)
        words[index*2+1]=bend
        index++
        j+=step
      }
    }
  }
  ranges[groups]=index
  return {words,centers,ranges}
}

// All plans partition the original fibers identically. A turn can interrupt
// a handoff at any point. Keep the already displayed groups and start the
// next handoff from their actual cumulative draw counts.
export function strandTransition(){
  const active=new Array(groups),ranges=new Uint32Array(groups+1)
  let target,origin=0,done=0,start=0,duration=0
  function advance(plan,now,ms){
    if(plan!==target){
      duration=target?ms:0
      if(target){
        for(let i=0;i<groups;i++){
          const r=active[i].ranges
          ranges[i+1]=ranges[i]+r[i+1]-r[i]
        }
        origin=swapOrigin(ranges,plan.ranges)
      }
      target=plan
      start=now
      done=0
    }
    const end=duration&&ms?Math.min(groups,Math.floor(groups*(now-start)/duration)):groups
    if(end<=done)return false
    for(;done<end;done++)active[(origin+done)%groups]=plan
    return true
  }
  return {active,advance,get pending(){return done<groups},get target(){return target}}
}

export function previewOrder(fibers,guideSamples){
  const {ids,inner,times}=fibers
  const transition=strandTransition()
  const keys=new Uint16Array(movingBudget),counts=new Uint32Array(16384)
  const guideDepth=new Float32Array(guideSamples)
  const words=new Uint32Array(Math.ceil(movingBudget/1024)*2048)
  const texture=new T.DataTexture(words,1024,words.length/2048,T.RGIntegerFormat,T.UnsignedIntType)
  let x,y,z,offsets,slots,stored,indices
  // Once the transition is over, each span has a stable address. Keep the
  // two-word descriptors resident and stream just the live permutation.
  function sortView(direction){
    const plan=transition.target
    if(transition.pending)throw Error('Cannot index a mixed strand plan')
    if(stored!==plan){
      const rows=Math.ceil(plan.words.length/2048)
      if(indices?.image.height!==rows){
        indices?.dispose()
        indices=new T.DataTexture(new Uint32Array(rows*1024),1024,rows,T.RedIntegerFormat,T.UnsignedIntType)
      }
      words.set(plan.words)
      texture.needsUpdate=true
      stored=plan
    }
    return sort(direction,null,null,null,indices.image.data,true)
  }

  function correction(p){
    const slot=slots?slots[p]-1:p
    if(slot<0)return 0
    const k=4*slot
    return .001*(x*(offsets[k]-128)+y*(offsets[k+1]-128)+z*(offsets[k+2]-128))
  }
  // A merged interval can cross several knots. Interpolate the guide time
  // at each endpoint before sampling the motion, just like the shader.
  function displacement(first,phase,guide){
    const step=phase/fractions|0,p=first+step,t=(phase%fractions)/fractions
    const f=times?times[p]+(t?(times[p+1]-times[p])*t:0):p%N+t
    const j=f|0,i=guide+j
    let d=guideDepth[i]
    if(j!==f)d+=(guideDepth[i+1]-d)*(f-j)
    if(offsets)d+=t?correction(p)*(1-t)+correction(p+1)*t:correction(p)
    return d
  }
  function sort(direction,delta,contact,directory,output=words,indexed=false){
    x=direction.x*2000;y=direction.y*2000;z=direction.z*2000
    offsets=contact;slots=directory
    if(delta)for(let i=0,k=0;i<guideDepth.length;i++,k+=4)
      guideDepth[i]=x*delta[k]+y*delta[k+1]+z*delta[k+2]
    else if(offsets)guideDepth.fill(0)
    counts.fill(0)
    let size=0,previous=-1,endDepth=0
    for(let g=0;g<groups;g++){
      const {words:src,centers,ranges}=transition.active[g]
      for(let j=ranges[g];j<ranges[g+1];j++){
        const i=3*j,code=src[2*j],p=(code&(spatialBend-1))>>>10,fiber=p/N|0
        let d=4096.5+x*centers[i]+y*centers[i+1]+z*centers[i+2]
        if(delta||offsets){
          const start=(code>>>6)&15,guide=ids[fiber]*N
          // A run shares the exact end sample with its next span, even
          // across knots. Project each shared endpoint only once.
          const phase=p*fractions+start,steps=code&63
          const left=phase===previous?endDepth:displacement(p,start,guide)
          previous=phase+steps
          endDepth=displacement(p,start+steps,guide)
          d+=.5*(left+endDepth)
        }
        const bin=(Math.max(0,Math.min(8191,d))<<1)|(inner?.[fiber]?0:1)
        keys[size++]=bin
        counts[bin]++
      }
    }
    if(size>movingBudget)throw Error('Adaptive hair exceeded the strand budget')
    let first=0
    for(let i=0;i<counts.length;i++){
      const n=counts[i]
      counts[i]=first
      first+=indexed?n:2*n
    }
    if(indexed){
      for(let i=0;i<size;i++)output[counts[keys[i]]++]=i
      indices.needsUpdate=true
      return size
    }
    stored=null
    let index=0
    for(let g=0;g<groups;g++){
      const {words:src,ranges}=transition.active[g]
      for(let j=ranges[g];j<ranges[g+1];j++){
        const bin=keys[index++],k=counts[bin]
        counts[bin]+=2
        output[k]=src[2*j];output[k+1]=src[2*j+1]
      }
    }
    offsets=slots=null
    texture.needsUpdate=true
    return size
  }
  return {sort,sortView,transition,texture,get indices(){return stored?indices:null},
    direct(){stored=null},
    dispose(){texture.dispose();indices?.dispose()}}
}
