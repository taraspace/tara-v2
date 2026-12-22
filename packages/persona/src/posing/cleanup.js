// A shape fit can squeeze the two sides of an existing narrow fold into
// each other. Filter the fitted displacement in anchor space so both sides
// follow the local fit together, preserving the original crease topology.
import {normals,smooth} from '../math/mesh.js'

export function createBindCleanup(data){
  const a=data.anchor
  const patches=[],inner=[]
  for(let i=0;i<a.length;i+=3){
    const x=Math.abs(a[i]),y=a[i+1],z=a[i+2],s=Math.sign(a[i])
    if(y>.61&&y<.818&&x<.058&&s)inner.push([i,s,smooth(.818,.78,y)*smooth(.61,.675,y)*smooth(.0001,.002,x)])
    let w=0
    if(y<.048&&z>.13&&x>.15){
      w=smooth(.132,.154,z)*smooth(.20,.175,z)*smooth(.034,.016,y)*smooth(.021,.005,Math.abs(x-.187-.32*(z-.162)))
    }else if(y>1.20&&y<1.342&&x>.116&&x<.252){
      w=smooth(.046,.014,Math.abs(x-.18))*smooth(.069,.044,Math.abs(z+.03))*smooth(.058,.023,Math.abs(y-1.264))
    }
    if(w>0)patches.push([i,w])
  }
  const kernels=patches.map(([i,w])=>{
    const ids=[],weights=[],r=a[i+1]>.1?.024:.010
    let sum=0
    for(const [j] of patches){
      const d=((a[i]-a[j])**2+(a[i+1]-a[j+1])**2+(a[i+2]-a[j+2])**2)/(r*r)
      if(d>=1)continue
      ids.push(j)
      weights.push((1-d)**3)
      sum+=weights.at(-1)
    }
    return {i,w,ids:Uint32Array.from(ids),weights:Float32Array.from(weights,v=>v/sum)}
  })
  // Compare two opposing points at each of the template folds. Leave a
  // well-resolved gap alone, including the neutral and slender upper arm.
  const landmark=(s,x,y,z)=>{
    let nearest=Infinity,idx=0
    for(let i=0;i<a.length;i+=3){
      const d=(a[i]-s*x)**2+(a[i+1]-y)**2+(a[i+2]-z)**2
      if(d<nearest){idx=i;nearest=d}
    }
    return idx
  }
  const stamps=[1,-1].map(s=>[
    landmark(s,.1821,1.257,-.037),landmark(s,.1788,1.255,-.034),
    landmark(s,.187,.007,.1625),landmark(s,.186,.008,.1624)
  ])
  return function clean(rest,{sectionFolds=false}={}){
    const src=rest.positions,p=src.slice()
    const pressure=stamps.map(([a,b,c,d],side)=>{
      const s=side?-1:1
      return [smooth(.003,.001,s*(src[a]-src[b])),smooth(.0011,.0004,s*(src[c]-src[d]))]
    })
    for(const [i,s,w] of inner){
      const x=s*p[i]
      if(x<.004)p[i]+=w*s*.0004*Math.log1p(Math.exp(Math.min(80,(.0006-x)*2500)))
    }
    for(const {i,w,ids,weights} of kernels){
      // A custom section fit can reverse a fold vertically without reducing
      // the lateral gap. Share the 3D local displacement through its crest.
      const crease=sectionFolds&&a[i+1]>1.20
        ?smooth(.033,.012,Math.abs(Math.abs(a[i])-.180))*smooth(.043,.017,Math.abs(a[i+1]-1.265))
        :0
      const pressureWeight=w*Math.max(crease,pressure[+(a[i]<0)][+(a[i+1]<.1)])
      if(!pressureWeight)continue
      let x=0,y=0,z=0
      for(let a0=0;a0<ids.length;a0++){
        const k=ids[a0],b=weights[a0]
        x+=(src[k]-a[k])*b;y+=(src[k+1]-a[k+1])*b;z+=(src[k+2]-a[k+2])*b
      }
      p[i]+=(a[i]-src[i]+x)*pressureWeight
      if(crease)p[i+1]+=(a[i+1]-src[i+1]+y)*w*crease
      p[i+2]+=(a[i+2]-src[i+2]+z)*pressureWeight
    }
    return {...rest,positions:p,normals:normals(p,data.triangles)}
  }
}
