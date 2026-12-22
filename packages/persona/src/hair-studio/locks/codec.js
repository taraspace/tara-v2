// Random-access lock displacements, one independently transferable Int16
// packet per key. Never quantize simulation state or feed it back to physics.
// L1 header: magic, count, one tag per lock, followed by packed rows.
//   0           all stationary
//   -(id+1)     copy a representative row, potentially later in the key
//   1..256      high eight bits of the active mask + 1, then the low word
//               in the payload, then signed xyzt for every set bit
//   -32768      verbatim float row for unusually large displacements
const magic=0x4c31,maxLocks=960,width=24*4,raw=-32768
const xyz=65536,angle=32768

// Each component has at most half a quantization step of error, plus
// 1 micrometre (or microradian) when sharing a row. Total positional
// error stays below 0.015 mm. Reject NaN here even if the row is shared.
function shared(motion,a,b){
  for(let j=0;j<width;j++)if(!(Math.abs(motion[a+j]-motion[b+j])<=1e-6))return false
  return true
}

// Each worker reuses one scratch area. Only an exact-size slice leaves
// the encoder: transferring or storing a subarray would retain the slack.
let scratch=new Int16Array(0)
export function packLockMotion(motion,rig){
  const count=motion.length/width
  if(!(motion instanceof Float32Array)||!Number.isInteger(count)||count<1||count>maxLocks)
    throw Error('Invalid lock motion size')
  const leaders=rig?.parentRepresentatives,parent=rig?.parent
  if(leaders&&parent?.length!==count)throw Error('Lock motion does not match rig')
  const capacity=2+count*(2*width+1)
  if(scratch.length<capacity)scratch=new Int16Array(capacity)
  const words=scratch
  words[0]=magic
  words[1]=count
  let p=2+count
  for(let i=0;i<count;i++){
    const start=i*width,leader=leaders?leaders[parent[i]]:i
    if(leader!==i){
      if(!(leader<count&&leader>=0&&parent[leader]===parent[i]))throw Error('Invalid lock motion leader')
      if(shared(motion,start,leader*width)){
        words[2+i]=-1-leader
        continue
      }
    }
    const low=p++
    let mask=0
    for(let j=0;j<width;j+=4){
      const k=start+j
      const x=Math.round(motion[k]*xyz),y=Math.round(motion[k+1]*xyz),
        z=Math.round(motion[k+2]*xyz),t=Math.round(motion[k+3]*angle)
      if(!(Math.max(Math.abs(x),Math.abs(y),Math.abs(z),Math.abs(t))<=32767)){
        for(let k=start;k<start+width;k++)if(!Number.isFinite(motion[k]))throw Error('Non-finite lock motion')
        words.set(new Int16Array(motion.buffer,motion.byteOffset+start*4,2*width),low)
        p=low+2*width
        mask=-1
        break
      }
      if(!(x|y|z|t))continue
      mask|=1<<(j/4)
      words[p++]=x;words[p++]=y;words[p++]=z;words[p++]=t
    }
    if(mask===-1)words[2+i]=raw
    else if(mask){
      words[2+i]=1+(mask>>>16)
      words[low]=mask
    }else{
      words[2+i]=0
      p=low
    }
  }
  return words.slice(0,p)
}

function invalid(){throw Error('Invalid lock motion packet')}

export function lockMotionLength(packet){
  if(!(packet instanceof Int16Array)||packet[0]!==magic||!(packet[1]>0&&packet[1]<=maxLocks)||
    packet.length<2+packet[1])invalid()
  return packet[1]*width
}

// Supply a Float32 view into an existing frame buffer for allocation-free
// decode. Clear inactive stations even if the previous key had full motion.
export function unpackLockMotion(packet,out){
  const length=lockMotionLength(packet),count=packet[1]
  out??=new Float32Array(length)
  if(!(out instanceof Float32Array)||out.length!==length||out.buffer===packet.buffer)invalid()
  out.fill(0)
  let p=2+count
  for(let i=0;i<count;i++){
    const tag=packet[2+i],start=i*width
    if(tag===raw){
      if(p+2*width>packet.length)invalid()
      new Int16Array(out.buffer,out.byteOffset+start*4,2*width).set(packet.subarray(p,p+2*width))
      p+=2*width
      for(let k=start;k<start+width;k++)if(!Number.isFinite(out[k]))invalid()
    }else if(tag>0){
      if(tag>256||p>=packet.length)invalid()
      let mask=((tag-1)<<16)|(packet[p++]&65535)
      if(!mask)invalid()
      for(;mask;mask&=mask-1){
        const j=start+4*(31-Math.clz32(mask&-mask))
        if(p+4>packet.length)invalid()
        out[j]=packet[p++]/xyz;out[j+1]=packet[p++]/xyz
        out[j+2]=packet[p++]/xyz;out[j+3]=packet[p++]/angle
      }
    }
  }
  if(p!==packet.length)invalid()
  for(let i=0;i<count;i++){
    const tag=packet[2+i]
    if(tag>=0||tag===raw)continue
    const ref=-1-tag
    if(ref>=count||packet[2+ref]<0&&packet[2+ref]!==raw)invalid()
    out.copyWithin(i*width,ref*width,(ref+1)*width)
  }
  return out
}
