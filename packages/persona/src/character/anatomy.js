// Relative energy of the local deformation modes at each point, normalized
// across anatomical groups. The channel names are the saved control IDs.
export function activationMasks(b){
  const names=[],part=b.rawNames.map(name=>{
    const key=name.replace(/^local_/,'').replace(/_\d+$/,'').replace(/_[lr]$/,'')
    if(key.startsWith('joint_'))return -1
    if(!names.includes(key))names.push(key)
    return names.indexOf(key)
  })
  const n=b.vertexCount,values=new Uint8ClampedArray(n*names.length),energy=new Float64Array(names.length)
  for(let i=0;i<n;i++){
    energy.fill(0)
    for(let j=b.basisOffsets[i];j<b.basisOffsets[i+1];j++){
      const a=part[b.basisIds[j]],k=3*j
      if(a>=0)energy[a]+=b.basis[k]**2+b.basis[k+1]**2+b.basis[k+2]**2
    }
    let sum=0
    for(let r=0;r<energy.length;r++)sum+=energy[r]=Math.sqrt(energy[r])
    if(sum>0)for(let r=0;r<energy.length;r++)values[r*n+i]=255*energy[r]/sum
  }
  return {regionNames:names,masks:new Uint8Array(values.buffer)}
}

export function twistJoints(jointNames){
  const twists={}
  for(const side of ['_l','_r']){
    const id=(name)=>jointNames.indexOf(name+side)
    for(const [upper,lower,end,near,far] of [['upperarm','lowerarm','hand',.2,.8],['thigh','calf','foot',0,.5]]){
      const swing=name=>[[id(name+'_correctiveRoot')],[.5]]
      const twist=name=>[[id(name+'_twist_01'),id(name+'_twist_02')],[Math.fround(near),Math.fround(far)]]
      twists[id(upper)]={swing:swing(upper),twist:twist(upper)}
      twists[id(lower)]={swing:swing(lower)}
      twists[id(end)]={twist:twist(lower)}
    }
  }
  if(Object.hasOwn(twists,-1)||Object.values(twists).some(t=>Object.values(t).some(([ids])=>ids.includes(-1))))
    throw Error('Missing twist joint')
  return twists
}
