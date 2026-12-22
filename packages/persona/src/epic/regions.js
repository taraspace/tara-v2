const f=Math.fround
const lerp=(value,target,alpha)=>f(value+f(f(alpha)*f(f(target)-value)))

// Control and scale edits use the current value, so donor order matters.
// Displacements always use the original rest frame as their reference.
export function blendFields(masks,source,base,active,selection,type){
  const {table,ids,weights}=masks
  const shape=type!=='Skeleton',skeleton=type!=='Shape'
  const raw=new Float32Array(source.raw),v=new Float32Array(base.v),j=new Float32Array(base.j)
  const hasSeam=base.seam.length>0||(shape&&active.some(row=>row.offset.seam.length>0))
  const seam=new Float32Array(hasSeam?v.length:0)
  seam.set(base.seam)
  let scale=f(base.scale)
  for(const name of selection.regions){
    const row=table[name]
    for(const {file,alpha:weight,offset} of active){
      const alpha=f(weight)
      if(skeleton){
        for(const i of row.skeleton)raw[i]=lerp(raw[i],file.raw[i],alpha)
        for(const joint of row.joints){
          for(let i=joint*3;i<joint*3+3;i++)j[i]+=f(alpha*f(offset.j[i]-base.j[i]))
        }
      }
      if(shape){
        for(const i of row.shape)raw[i]=lerp(raw[i],file.raw[i],alpha)
        for(let k=row.offset;k<row.offset+row.count;k++){
          const w=f(alpha*weights[k]),start=3*ids[k]
          for(let i=start;i<start+3;i++){
            v[i]+=f(w*f(offset.v[i]-base.v[i]))
            if(hasSeam)seam[i]+=f(w*f((offset.seam[i]??0)-(base.seam[i]??0)))
          }
        }
      }
    }
  }
  if(selection.global&&skeleton){
    for(const {alpha,offset} of active)scale=lerp(scale,offset.scale,alpha)
  }
  return {raw,v,j,seam,scale,floor:base.floor}
}

export function createRegions(b){
  const nv=b.vertexCount*3,nj=b.jointNames.length*3,nr=b.rawNames.length
  function validate(file,{v,j,seam}){
    if(file.raw.length!==nr||v.length!==nv||j.length!==nj||seam.length&&seam.length!==nv)
      throw Error('Invalid regional inputs')
  }
  return (masks,source,base,active,region,symmetry,type)=>{
    if(!active.length||active.length>3||!['Both','Shape','Skeleton'].includes(type)||
       region!=='Whole'&&!masks.keys.includes(region))return null
    validate(source,base)
    for(const {file,offset} of active)validate(file,offset)
    // On overlapping masks, sum the requested side first. The order
    // affects the last bit of the stored displacements.
    const global=region==='Whole',regions=global?masks.keys:[region]
    if(symmetry&&/_[lr]$/.test(region))
      regions.push(region.slice(0,-1)+(region.endsWith('_l')?'r':'l'))
    for(const name of regions){
      for(const id of masks.table[name].joints)
        if(!Number.isInteger(id)||id<0||3*id>=nj)throw Error('Invalid joint mask')
    }
    return blendFields(masks,source,base,active,{global,regions},type)
  }
}
