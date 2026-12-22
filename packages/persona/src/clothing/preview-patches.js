import {MeshoptSimplifier} from 'meshoptimizer/meshopt_simplifier.module.js'

// Work in local vertex numbers. A sparse patch in a large garment must
// not marshal the whole garment into WASM for every simplification.
export async function buildPatches({indices,groups,positions,normals,uv}){
  await MeshoptSimplifier.ready
  const patches=[]
  for(const {start,count,materialIndex} of groups){
    const end=start+count
    for(let i=start;i<end;){
      const n=Math.min(2048*3,end-i)
      const levels=[],patch={start:i,count:n,materialIndex,levels}
      patches.push(patch)
      i+=n
      if(n<192)continue
      const ids=new Map(),local=new Uint32Array(n)
      for(let k=0;k<n;k++){
        const id=indices[patch.start+k]
        if(!ids.has(id))ids.set(id,ids.size)
        local[k]=ids.get(id)
      }
      const vertex=Uint32Array.from(ids.keys()),xyz=new Float32Array(3*ids.size)
      const attrs=new Float32Array(5*ids.size)
      let x=0,y=0,z=0
      for(let j=0;j<vertex.length;j++){
        const v=vertex[j]
        x+=xyz[j*3]=positions[3*v]
        y+=xyz[j*3+1]=positions[3*v+1]
        z+=xyz[j*3+2]=positions[3*v+2]
        for(let k=0;k<3;k++)attrs[5*j+k]=normals[v*3+k]
        if(uv){attrs[5*j+3]=uv[v*2];attrs[5*j+4]=uv[v*2+1]}
      }
      x/=ids.size;y/=ids.size;z/=ids.size
      let radius=0
      for(let j=0;j<xyz.length;j+=3)
        radius=Math.max(radius,(xyz[j]-x)**2+(xyz[j+1]-y)**2+(xyz[j+2]-z)**2)
      Object.assign(patch,{x,y,z,radius:Math.sqrt(radius)})
      // LockBorder protects all cuts between batches as well as hems and
      // UV seams. Always simplify from the master, so errors don't compound.
      let length=n
      for(const tolerance of [.00004,.00009,.00018,.00036,.00072,.00144,.00288]){
        const [out,error]=MeshoptSimplifier.simplifyWithAttributes(local,xyz,3,attrs,5,
          [.001,.001,.001,.002,.002],null,Math.ceil(n/24)*3,tolerance,['LockBorder','ErrorAbsolute'])
        if(out.length>=length*.91||!out.length||!Number.isFinite(error))continue
        const list=new indices.constructor(out.length)
        for(let j=0;j<out.length;j++)list[j]=vertex[out[j]]
        levels.push({list,error:Math.max(tolerance*.5,error)})
        length=list.length
        if(length<=n*.13)break
      }
    }
  }
  return patches
}
