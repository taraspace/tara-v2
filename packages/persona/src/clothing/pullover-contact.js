// Transfer one coherent surface per layer. A button shank, loose tuft or
// individual stitch is not a second waistband. Excluding trim also keeps the
// moving lower layer small enough to accompany the body in a single bake.
const surfaces={
  plaidMini:['pleats','waistband'],
  cutoff:['legs','waistband','pockets']
}

export const supportsPullover=type=>Object.hasOwn(surfaces,type)

export function contactPanels(type,indices,groups){
  const names=surfaces[type]
  const vertices=[],lookup=new Map(),faces=[]
  for(const {name,start,count} of groups){
    if(!names.includes(name))continue
    for(let i=start;i<start+count;i++){
      const k=indices[i]
      if(!lookup.has(k)){
        lookup.set(k,vertices.length)
        vertices.push(k)
      }
      faces.push(lookup.get(k))
    }
  }
  if(!faces.length)throw Error('Missing contact surface for '+type)
  return {
    indices:faces,
    sample(source){
      const p=new Float32Array(vertices.length*3)
      for(let i=0;i<vertices.length;i++){
        const j=3*vertices[i]
        p[3*i]=source[j];p[3*i+1]=source[j+1];p[3*i+2]=source[j+2]
      }
      return p
    }
  }
}
