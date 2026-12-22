import {N,stride} from './curves.js'

// Only retain contacts. Each pair stores a point index and three signed
// millimetre offsets from guide motion. No per-fiber history is simulated.
export function followerContacts({out,ids,times},motion,field,initial){
  const p=new Float32Array(stride),base=new Float32Array(stride),mid=new Float32Array(3)
  const pairs=[]
  for(let id=0;id<ids.length;id++){
    const start=id*stride,g=ids[id]*N*4
    let first=stride
    for(let j=0;j<N;j++){
      const i=3*j
      const t=times?.[id*N+j]??j,k=Math.floor(t)
      for(let d=0;d<3;d++){
        const a=g+4*k+d
        const delta=t===k?motion[a]:motion[a]+(motion[a+4]-motion[a])*(t-k)
        p[i+d]=base[i+d]=out[start+i+d]+delta
      }
      if(initial)for(let d=0;d<3;d++)p[i+d]+=(initial[4*(id*N+j)+d]-128)*.001
      if(j<2||p[i+1]>1.53)continue
      first=Math.min(first,i)
      field.project(p,i,.0105,.016)
    }
    if(first===stride)continue
    // Check the chord over a collar ridge as well as its endpoints.
    for(let i=first;i<stride;i+=3){
      for(const t of [.5,.25,.75]){
        for(let d=0;d<3;d++)mid[d]=p[i+d-3]*(1-t)+p[i+d]*t
        if(!field.project(mid,0,.0085))continue
        for(let d=0;d<3;d++){
          const push=mid[d]-p[i+d-3]*(1-t)-p[i+d]*t
          p[i+d-3]+=push;p[i+d]+=push
        }
      }
    }
    for(let i=first-3;i<stride;i+=3){
      let bits=0
      for(let d=0;d<3;d++){
        const mm=Math.round((p[i+d]-base[i+d])*1000)
        bits|=(Math.max(-127,Math.min(127,mm))&255)<<(d*8)
      }
      if(bits)pairs.push((start+i)/3,bits)
    }
  }
  return new Uint32Array(pairs)
}

// Merge sorted sparse tables directly into the transfer buffer. RGBA8
// is expanded only for the single frame going to the GPU.
export function blendContacts(out,a,b,t){
  out.fill(128)
  let i=0,j=0
  while(i<a.length||j<b.length){
    const idx=Math.min(a[i]??Infinity,b[j]??Infinity)
    let x=0,y=0
    if(a[i]===idx){x=a[i+1];i+=2}
    if(b[j]===idx){y=b[j+1];j+=2}
    for(let d=0;d<3;d++){
      const shift=24-d*8
      out[idx*4+d]=128+Math.round((x<<shift>>24)*(1-t)+(y<<shift>>24)*t)
    }
  }
}

// A regular loop has a known set of points that ever touch the body. After
// persistence, give those points contiguous IDs for blendContacts and the
// GPU. Preserve ordering, including points seen only at the loop join.
// Stored and streamed tables continue to use their original point IDs.
export function compactContacts(samples,pointCount){
  if(!samples.length||!samples[0].contact)return
  if(!Number.isInteger(pointCount)||pointCount<1||pointCount>20000*N)throw Error('Invalid hair point count')
  const height=Math.ceil(pointCount/1024)
  // Pad the underlying buffer once to hold a 1024-wide R32UI texture.
  const slots=new Uint32Array(height*1024).subarray(0,pointCount)
  const tables=new Set()
  for(const sample of samples){
    tables.add(sample.contact)
    for(const join of sample.joinContacts??[])if(join)tables.add(join)
  }
  for(const pairs of tables){
    if(!(pairs instanceof Uint32Array)||pairs.length%2)throw Error('Invalid hair contacts')
    for(let i=0;i<pairs.length;i+=2){
      if(pairs[i]>=pointCount)throw Error('Hair contact outside fitted strands')
      slots[pairs[i]]=1
    }
  }
  let used=0
  for(let i=0;i<slots.length;i++)if(slots[i])slots[i]=++used
  const rows=Math.ceil(used/1024)
  if(rows===height)return // Dense addressing costs less than a redundant directory.
  for(const sample of samples)sample.contactSize=rows*4096
  // An explicit empty table disables live drape, just as a dense neutral
  // frame did. No directory or correction texture needs a real upload.
  if(!used)return new Uint32Array(0)
  for(const pairs of tables)for(let i=0;i<pairs.length;i+=2)pairs[i]=slots[pairs[i]]-1
  return slots
}
