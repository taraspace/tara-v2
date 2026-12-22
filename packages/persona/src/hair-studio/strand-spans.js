import * as T from 'three'
import {N} from './curves.js'
import {scalpOrigin} from './scalp-field.js'

// Pack one absolute start knot, four bits of local phase and six bits of
// stride. A wide shot can skip two knots, so the stride reaches 36 twelfths.
export const fractions=12
const maxParts=fractions,averageParts=3,bins=16,width=2*bins+1

// For cubic p(t), write -p''(t)/8 = E + H*(2t-1). The midpoint's
// deviation from the straight span [s,t] equals
// (t-s)^2 * (E + H*(s+t-1)). The relative lengths and angle of E and
// H determine the best split. Cache a table of these normalized shapes.
function patterns(){
  const errors=new Float32Array((bins+1)*width*(maxParts+1)),masks=new Uint16Array(errors.length)
  const stride=fractions+1,cost=new Float64Array(stride*stride)
  const best=new Float64Array(stride),path=new Uint16Array(stride)
  for(let i=0;i<=bins;i++)for(let j=-bins;j<=bins;j++){
    const e=i/bins,h=1-e,q=(i*width+j+bins)*(maxParts+1)
    const square=t=>e*e+2*e*h*(j/bins)*t+h*h*t*t
    for(let u=0;u<fractions;u++)for(let v=u+1;v<=fractions;v++){
      const len=(v-u)/fractions,t=(v+u)/fractions-1
      // The two quarter samples catch S-bends whose midpoint lies on the line.
      const worst=Math.max(square(t),.5625*square(t-len/6),.5625*square(t+len/6))
      cost[u*stride+v]=worst*len**4
    }
    best.fill(Infinity);best[0]=0
    for(let k=1;k<=maxParts;k++){
      // Minimize the worst error seen so far. Visiting endpoints v in
      // descending order leaves all possible predecessors u intact.
      for(let v=fractions;v>=k;v--){
        let error=Infinity,mask=0
        for(let u=k-1;u<v;u++){
          const d=Math.max(best[u],cost[u*stride+v])
          if(d<error){error=d;mask=path[u]|(1<<u)}
        }
        best[v]=error;path[v]=mask
      }
      errors[q+k]=best[fractions]
      masks[q+k]=path[fractions]
    }
  }
  return {errors,masks}
}

let shapes
function chooseSpans(out,highest){
  const {errors,masks}=shapes??=patterns()
  const count=out.length/3,choices=new Uint16Array(count),sizes=new Uint32Array(maxParts+1)
  const budget=count/N*(N-1)*averageParts
  let total=0,maxBend=0
  for(let i=0;i<count;i+=N){
    let lx,ly,lz
    for(let p=i;p<i+N-1;p++){
      const j=3*p,k=j+3,r=p===i+N-2?k:k+3
      const x=out[k]-out[j],y=out[k+1]-out[j+1],z=out[k+2]-out[j+2]
      const len=Math.sqrt(x*x+y*y+z*z)
      if(p===i){
        const scale=1/(len||1)
        lx=x*scale;ly=y*scale;lz=z*scale
      }
      let rx=out[r]-out[j],ry=out[r+1]-out[j+1],rz=out[r+2]-out[j+2]
      const scale=1/(Math.sqrt(rx*rx+ry*ry+rz*rz)||1)
      rx*=scale;ry*=scale;rz*=scale
      const ex=(lx-rx)*len*.125,ey=(ly-ry)*len*.125,ez=(lz-rz)*len*.125
      const hx=(2*x-(rx+lx)*len)*.375,hy=(2*y-(ry+ly)*len)*.375,hz=(2*z-(rz+lz)*len)*.375
      // In metres. Hold a tighter tolerance at the crown and on very short
      // arcs. Limit straight spans too, to sample dye, shine and occlusion.
      // Spend more of the fixed budget on exposed arches close to the
      // fitted groom's highest point, where hard corners meet the sky.
      const y0=.5*(out[j+1]+out[k+1])
      const crown=Math.max(0,Math.min(1,(y0-1.6)/.06))
      const lift=crown*Math.max(0,Math.min(1,(y0-highest+.040)/.020))
      const tol=Math.min(.00018-.00010*crown-.00006*lift,Math.max(.00001,len*.02))
      const floor=tol*(len/(.018-.010*lift))**2
      const e=Math.sqrt(ex*ex+ey*ey+ez*ez+floor*floor),h=Math.sqrt(hx*hx+hy*hy+hz*hz)
      const magnitude=e+h
      const bin=Math.floor(bins*e/(magnitude||1)+.5)
      const angle=Math.floor(bins*(ex*hx+ey*hy+ez*hz)/(e*h||1)+.5)
      const q=(bin*width+angle+bins)*(maxParts+1)
      let parts=1
      while(parts<maxParts&&magnitude*magnitude*errors[q+parts]>tol*tol)parts++
      choices[p]=q+parts
      sizes[parts]++
      total+=parts
      // Rest offset t*(1-t)*mix(m,n,t) is bounded by |E|+|H|/3.
      maxBend=Math.max(maxBend,e+h/3)
      lx=rx;ly=ry;lz=rz
    }
  }
  // Very curly grooms may ask for more than the previous fixed draw
  // budget. Distribute reductions across the fit, one level at a time.
  for(let k=maxParts;total>budget;k--){
    const drop=Math.min(total-budget,sizes[k])
    let due=0
    for(let i=0;i<count;i++)if(choices[i]%(maxParts+1)===k){
      due+=drop
      if(due>=sizes[k]){choices[i]--;due-=sizes[k]}
    }
    sizes[k-1]+=drop
    total-=drop
  }
  for(let i=0;i<count;i++)choices[i]=masks[choices[i]]
  return {choices,total,unit:(maxBend||1)/511}
}

// The two endpoints of the drawn line have a real Hermite offset from
// the original chord. Store their mean displacement in 3 signed 10-bit
// fields. Project it with the view each frame, after moving the knots.
function bakeSpans({out,ids,inner},{choices,total,unit}){
  const codes=new Uint32Array(total),bends=new Int32Array(total)
  let index=0
  for(let i=0;i<ids.length;i++)for(let j=0;j<N-1;j++){
    const p=i*N+j,a=p*3,b=a+3,prev=j===0?a:a-3,next=j===N-2?b:b+3
    const x=out[b]-out[a],y=out[b+1]-out[a+1],z=out[b+2]-out[a+2]
    const d=Math.sqrt(x*x+y*y+z*z)
    const lx=out[b]-out[prev],ly=out[b+1]-out[prev+1],lz=out[b+2]-out[prev+2]
    const rx=out[next]-out[a],ry=out[next+1]-out[a+1],rz=out[next+2]-out[a+2]
    const l=d/(Math.sqrt(lx*lx+ly*ly+lz*lz)||1),r=d/(Math.sqrt(rx*rx+ry*ry+rz*rz)||1)
    const mx=l*lx-x,my=l*ly-y,mz=l*lz-z,nx=x-r*rx,ny=y-r*ry,nz=z-r*rz
    let mask=(choices[p]&~1)|(1<<fractions),left=0
    while(mask){
      const right=31-Math.clz32(mask&-mask)
      codes[index]=(p<<10)|(left<<6)|(right-left)
      const t=left/fractions,s=right/fractions
      const u=.5*(s*(1-s)**2+t*(1-t)**2)/unit,v=.5*(s*s*(1-s)+t*t*(1-t))/unit
      const dx=Math.floor(u*mx+v*nx+.5),dy=Math.floor(u*my+v*ny+.5),dz=Math.floor(u*mz+v*nz+.5)
      bends[index++]=(dx<<22)|((dy&1023)<<12)|((dz&1023)<<2)|(inner?.[i]?0:1)
      left=right
      mask&=mask-1
    }
  }
  return {codes,bends}
}

function atlas(size){
  const rows=Math.ceil(size/1024)
  return new T.DataTexture(new Uint32Array(rows*1024),1024,rows,T.RedIntegerFormat,T.UnsignedIntType)
}

// The per-camera work is a single projection per knot, a linear pass over
// the pre-baked spans and a stable counting sort into the active texture.
export function strandOrder(geometry,fibers,guideSamples,uniform,skipWide){
  const {out,ids,inner,times}=fibers
  const division=chooseSpans(out,geometry.boundingBox.max.y)
  const {choices,total,unit}=division
  let full,near,far,wideCodes,keys,cursor,depth,guideDepth
  function order(wide,direction,delta,offsets,slots){
    // An adaptive viewport needs only the subdivision masks. Delay the
    // full draw buffers until the first still or full-detail inspection.
    if(!keys){
      keys=new Uint16Array(total)
      cursor=new Uint32Array(16384)
      depth=new Float32Array(ids.length*N)
      guideDepth=new Float32Array(guideSamples)
    }
    const x=direction.x*2000,y=direction.y*2000,z=direction.z*2000
    const origin=4096.5-x*scalpOrigin[0]-y*scalpOrigin[1]-z*scalpOrigin[2]
    for(let j=0,k=0;j<guideDepth.length;j++,k+=4)
      guideDepth[j]=x*delta[k]+y*delta[k+1]+z*delta[k+2]
    for(let i=0,p=0,k=0;i<ids.length;i++){
      const guide=ids[i]*N
      for(let j=0;j<N;j++,p++,k+=3){
        const t=times?times[p]:j,a=t|0,d=guideDepth[guide+a]
        const move=t===a?d:d+(guideDepth[guide+a+1]-d)*(t-a)
        depth[p]=origin+x*out[k]+y*out[k+1]+z*out[k+2]+move
      }
    }
    if(offsets)for(let p=0;p<depth.length;p++){
      const id=slots?slots[p]-1:p
      if(id<0)continue
      const k=4*id
      depth[p]+=.001*(x*(offsets[k]-128)+y*(offsets[k+1]-128)+z*(offsets[k+2]-128))
    }
    cursor.fill(0)
    let size=total
    if(wide){
      // Keep playback at one span per retained chord. The wide texture
      // shares neither draw range nor upload size with the near atlas.
      wideCodes??=new Uint32Array(ids.length*(N-1))
      size=0
      for(let i=0;i<ids.length;i++){
        let a=i*N
        const layer=inner?.[i]?0:1
        for(let j=1;j<N;j++){
          const b=i*N+j
          if(skipWide(out,b*3,j))continue
          const mid=(depth[a]+depth[b])*.5
          const key=(Math.max(0,Math.min(8191,mid))<<1)|layer
          keys[size]=key;cursor[key]++
          wideCodes[size++]=(a<<10)|((b-a)*fractions)
          a=b
        }
      }
      far??=atlas(size)
    }else{
      near??=atlas(total)
      const {codes,bends}=full??=bakeSpans(fibers,division)
      const ax=x*unit,ay=y*unit,az=z*unit
      for(let i=0;i<size;i++){
        const c=codes[i],p=c>>10,s=bends[i],d=depth[p]
        const f=((c>>5)&30)+(c&63)
        const bend=ax*(s>>22)+ay*(s<<10>>22)+az*(s<<20>>22)
        const mid=d+(depth[p+1]-d)*f/(2*fractions)+bend
        const key=(Math.max(0,Math.min(8191,mid))<<1)|(s&1)
        keys[i]=key;cursor[key]++
      }
    }
    let first=0
    for(let i=0;i<cursor.length;i++){
      const n=cursor[i]
      cursor[i]=first
      first+=n
    }
    const spans=uniform.value=wide?far:near
    const dst=spans.image.data,src=wide?wideCodes:full.codes
    for(let i=0;i<size;i++)dst[cursor[keys[i]]++]=src[i]
    geometry.instanceCount=size
    spans.needsUpdate=true
  }
  // The preview worker needs the same twelfths as the full draw, in
  // fiber order. Its copy is independent of the GPU's depth-sorted atlas.
  order.subdivisions={choices,spans:total}
  order.dispose=()=>{
    near?.dispose()
    far?.dispose()
    uniform.value=null
  }
  return order
}
