// Local cosine-weighted obscurance from oriented skin patches. A symmetric
// alternative to tracing rays per vertex (Bunnell, GPU Gems 2, ch. 14).
// Input positions in metres, unit normals, all indexed by welded skin ID.
const horizon=.0012
// A small radius confines soft shadows to close contact. Grid spacing
// always follows the largest active search radius, in metres.
function radius(value){
  return Number.isFinite(value)?Math.max(4,Math.min(10.5,value))*.001:.0105
}
const smooth=t=>t<=0?0:t>=1?1:t*t*(3-2*t)
function cell(x,y,z){return (x&31)|((y&31)<<5)|((z&31)<<10)}

// Exchange projected area once per unordered pair. Regularize the inverse
// fourth power at about one sample spacing, with the same variance in the
// cosine product for opposing walls. This keeps contact dark even between
// samples. Widen the horizon blend to 1.2 mm for facing patches to smooth sub-edge gaps.
function exchange(p,i0,i1,j0,j1,same,target,max2,limits){
  for(let i=i0;i<i1;i+=8){
    const x=p[i],y=p[i+1],z=p[i+2],nx=p[i+3],ny=p[i+4],nz=p[i+5],ai=p[i+6]
    const limit=limits?limits[p[i+7]]:max2
    let sum=0
    for(let j=same?i+8:j0;j<j1;j+=8){
      const dx=p[j]-x,dy=p[j+1]-y,dz=p[j+2]-z
      const d2=dx*dx+dy*dy+dz*dz
      // Across feet, use the shorter range for both members of the
      // pair so neither side casts beyond its own search radius.
      const r2=limits?Math.min(limit,limits[p[j+7]]):max2
      if(d2>=r2)continue
      const a=dx*nx+dy*ny+dz*nz,b=-(dx*p[j+3]+dy*p[j+4]+dz*p[j+5])
      if(a<=-horizon||b<=-horizon)continue
      const aj=p[j+6],variance=1.5*(ai+aj)
      const dot=nx*p[j+3]+ny*p[j+4]+nz*p[j+5]
      const opposition=Math.max(0,(1-dot)*.5)
      const alignment=.5+.5*opposition
      const overlap=opposition*alignment*smooth(alignment+Math.min(a,b)/horizon)
      const facing=Math.max(a,0)*Math.max(b,0)+variance*overlap
      // For parallel sheets at gap h the radial integral is
      // (1-h²/r²)^4, independent of the chosen sample variance.
      const taper=1-d2/r2
      const kernel=facing*taper*(1+(3*d2+4*variance)/r2)*(taper/(d2+variance))**2
      sum+=aj*kernel
      target[p[j+7]]+=ai*kernel
    }
    target[p[i+7]]+=sum
  }
}

export function createToeOcclusion({anchor,triangles},active,settings){
  // Only the domain uses the rest chart. Follow the forefoot arc, fade
  // before the instep, and keep the entire toe web inside the domain.
  const ids=[],t=[],mask=new Float32Array(active.length)
  for(let i=0;i<active.length;i++){
    if(!active[i])continue
    const k=3*i,u=anchor[k+2]+.45*(Math.abs(anchor[k])-.145)
    const w=smooth((u-.106)/.026)*smooth((.061-anchor[k+1])/.023)
    if(w){ids.push(i);mask[i]=w}
  }
  if(!ids.length)return (p,n,target)=>target.fill(0)
  const left=radius(settings?.left?.toeShadowRange),right=radius(settings?.right?.toeShadowRange)
  let min=Infinity,max=0
  for(const i of ids){
    const r=anchor[3*i]>0?left:right
    min=Math.min(min,r);max=Math.max(max,r)
  }
  // Short ranges produce many almost-empty cells. Search 27 wider cells
  // there and 125 finer ones at longer ranges, where each cell is denser.
  // Both grids cover the full radius, with the same exact pair tests.
  const span=max<=.0075?1:2
  const r2=max*max,invCell=span/max
  const limits=min<max?new Float32Array(active.length):null
  if(limits)for(const i of ids)limits[i]=(anchor[3*i]>0?left:right)**2
  for(let f=0;f<triangles.length;f+=3){
    const a=triangles[f],b=triangles[f+1],c=triangles[f+2]
    if(mask[a]||mask[b]||mask[c])t.push(a,b,c)
  }
  const area=new Float32Array(active.length),next=new Int32Array(active.length)
  const index=new Int32Array(32**3),keys=new Int32Array(ids.length),head=new Int32Array(ids.length)
  const packed=new Float32Array(8*ids.length),bounds=new Float32Array(6*ids.length)
  const start=new Int32Array(ids.length+1)

  function measure(p){
    area.fill(0)
    for(let f=0;f<t.length;f+=3){
      const a=3*t[f],b=3*t[f+1],c=3*t[f+2]
      const ux=p[b]-p[a],uy=p[b+1]-p[a+1],uz=p[b+2]-p[a+2]
      const vx=p[c]-p[a],vy=p[c+1]-p[a+1],vz=p[c+2]-p[a+2]
      const mx=uy*vz-uz*vy,my=uz*vx-ux*vz,mz=ux*vy-uy*vx
      // Each vertex takes a third of the triangle area, divided by pi.
      const share=Math.sqrt(mx*mx+my*my+mz*mz)/(6*Math.PI)
      area[t[f]]+=share;area[t[f+1]]+=share;area[t[f+2]]+=share
    }
  }

  // Pack nearby patches together so the pair loop reads contiguous memory.
  // The grid wraps, but the exact distance test rejects all aliased pairs.
  function group(p,n){
    let count=0
    index.fill(-1)
    for(const i of ids){
      const k=3*i
      if(!(area[i]>1e-14)||!(n[k]||n[k+1]||n[k+2]))continue
      const h=cell(Math.floor(p[k]*invCell),Math.floor(p[k+1]*invCell),Math.floor(p[k+2]*invCell))
      let c=index[h]
      if(c===-1){
        c=count++
        keys[c]=h;head[c]=-1;index[h]=c
      }
      next[i]=head[c];head[c]=i
    }
    let m=0
    for(let c=0;c<count;c++){
      let x0=Infinity,x1=-Infinity,y0=Infinity,y1=-Infinity,z0=Infinity,z1=-Infinity
      for(let i=head[c];i!==-1;i=next[i]){
        const k=3*i,x=p[k],y=p[k+1],z=p[k+2]
        x0=Math.min(x0,x);x1=Math.max(x1,x)
        y0=Math.min(y0,y);y1=Math.max(y1,y)
        z0=Math.min(z0,z);z1=Math.max(z1,z)
        packed[m]=x;packed[m+1]=y;packed[m+2]=z
        packed[m+3]=n[k];packed[m+4]=n[k+1];packed[m+5]=n[k+2]
        packed[m+6]=area[i];packed[m+7]=i
        m+=8
      }
      const j=6*c
      bounds[j]=x0;bounds[j+1]=x1;bounds[j+2]=y0;bounds[j+3]=y1;bounds[j+4]=z0;bounds[j+5]=z1
      start[c+1]=m
    }
    return count
  }
  return function update(p,n,target){
    target.fill(0)
    measure(p)
    const count=group(p,n)
    for(let c=0;c<count;c++){
      const h=keys[c],i=6*c,gx=h&31,gy=(h>>5)&31,gz=h>>10
      for(let z=gz-span;z<=gz+span;z++)for(let y=gy-span;y<=gy+span;y++)for(let x=gx-span;x<=gx+span;x++){
        const d=index[cell(x,y,z)]
        if(d<c)continue
        const j=6*d
        const dx=Math.max(0,bounds[i]-bounds[j+1],bounds[j]-bounds[i+1])
        const dy=Math.max(0,bounds[i+2]-bounds[j+3],bounds[j+2]-bounds[i+3])
        const dz=Math.max(0,bounds[i+4]-bounds[j+5],bounds[j+4]-bounds[i+5])
        if(dx*dx+dy*dy+dz*dz<r2)exchange(packed,start[c],start[c+1],start[d],start[d+1],c===d,target,r2,limits)
      }
    }
    // A single bounce can slightly overcount overlapping projected patches.
    for(const i of ids){
      const o=target[i]
      target[i]=mask[i]*(o>.9?1-.1/(1+10*(o-.9)):o)
    }
  }
}
