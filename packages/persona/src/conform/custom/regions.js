// Scan passes work on the unsplit surface. Use the active body's smooth
// region influences so fingers and toes phase in after the coarse fit.
export function scanMasks({vertexCount:n,regions},faceCount,names){
  const {hand,foot}=regions
  if(hand?.length!==n||foot?.length!==n||faceCount>n)throw Error('Missing scan regions')
  const data=new Float32Array(names.length*n)
  for(let i=0;i<n;i++){
    const body=i>=faceCount?1:0
    const extremity=Math.min(1,hand[i]+foot[i])*body
    const digits=extremity*extremity
    const weights={body_only:body,body_only_no_finger_toes:body-digits,full_refinement:1,
      hands_feet:extremity,toes_fingers:digits,toes_fingers_invert:1-digits}
    for(let j=0;j<names.length;j++){
      const value=weights[names[j]]
      if(!(value>=0&&value<=1))throw Error('Invalid scan region')
      data[j*n+i]=value
    }
  }
  return new Uint8Array(data.buffer)
}
