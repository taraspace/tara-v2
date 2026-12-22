import {smooth,normals} from '../math/mesh.js'

// Fit a tangent plane by weighting nearby vertices in the undeformed mesh.
// Keep the tangent coordinates fixed while relaxing changes in curvature.
const cache=new WeakMap()
function tangentWeights(data){
  const {anchor:a,topology:{offsets,neighbors}}=data
  const n=normals(a,data.triangles)
  const rows=[]
  for(let i=0;i<a.length;i+=3){
    const x=Math.abs(a[i]),y=a[i+1],z=a[i+2]
    if(x>.265||y<.64||y>1.532)continue
    const chest=smooth(.019,.093,z)*smooth(.181,.139,x)*smooth(1.095,1.193,y)*smooth(1.45,1.359,y)
    const lower=smooth(.64,.79,y)*smooth(1.24,1.04,y)*smooth(.211,.173,x)
      *smooth(.011,.073,Math.max(x,(y-.91)*.73))
    const shoulder=smooth(1.245,1.35,y)*smooth(1.49,1.42,y)*smooth(.028,.092,x)*smooth(.265,.207,x)
    // The upper trapezius continues into the nape past the shoulder
    // patch. Relax the lumbar valley less, retaining its centre line.
    const trap=smooth(1.255,1.405,y)*smooth(1.532,1.498,y)*smooth(.219,.107,x)
    const spine=smooth(.948,1.066,y)*smooth(1.425,1.24,y)*smooth(.091,.018,x)
    // Round the crest lightly as the shoulder drops into the deltoid.
    // Across the waist, ease changes in rib slope clear of the spine.
    const crest=shoulder*smooth(.244,.212,x)*smooth(.078,.165,x)*smooth(1.315,1.4,y)
    const flank=smooth(.978,1.088,y)*smooth(1.292,1.17,y)*
      smooth(.162,.097,x)*smooth(.039,.096,x)*smooth(.027,-.050,z)
    const back=Math.max(Math.max(trap,spine*.48)*smooth(-.016,-.056,z),.16*crest,.65*flank)
    if(!chest&&!lower&&!shoulder&&!back)continue
    const v=i/3,idx=[],raw=[]
    let total=0
    // Mean value coordinates balance irregular triangle sizes.
    const contributions=new Map()
    for(let j=offsets[v];j<offsets[v+1];j+=2){
      const j0=neighbors[j]*3,j1=neighbors[j+1]*3
      function tangent(k){
        const dx=a[k]-a[i],dy=a[k+1]-y,dz=a[k+2]-z
        const d=n[i]*dx+n[i+1]*dy+n[i+2]*dz
        return [dx-n[i]*d,dy-n[i+1]*d,dz-n[i+2]*d]
      }
      const u=tangent(j0),w=tangent(j1)
      const l=Math.hypot(...u),r=Math.hypot(...w)
      if(Math.min(l,r)<.0001)continue
      const cosine=Math.max(-.95,Math.min(1,(u[0]*w[0]+u[1]*w[1]+u[2]*w[2])/(l*r)))
      const t=Math.sqrt((1-cosine)/(1+cosine))
      contributions.set(j0,(contributions.get(j0)||0)+t/l)
      contributions.set(j1,(contributions.get(j1)||0)+t/r)
    }
    for(const [j,w] of contributions){idx.push(j);raw.push(w);total+=w}
    if(total)rows.push({i,shoulder,chest,lower,back,idx,weights:raw.map(w=>w/total)})
  }
  const patches={all:rows,back:rows.filter(r=>r.back)}
  cache.set(data,patches)
  return patches
}
export function fairTorso(data,p,bust,hip,cap,backBlend=0){
  if(!bust&&!hip&&!cap&&!backBlend)return
  const patches=cache.get(data)||tangentWeights(data)
  const rows=bust||hip||cap?patches.all:patches.back
  const source=p.slice()
  for(let k=0;k<13;k++){
    source.set(p)
    for(const {i,shoulder,chest,lower,back,idx,weights} of rows){
      const amount=Math.max(chest*bust+lower*hip,shoulder*cap,back*backBlend)
      if(!amount)continue
      for(let axis=0;axis<3;axis++){
        let mean=0
        for(let j=0;j<idx.length;j++)mean+=weights[j]*source[idx[j]+axis]
        p[i+axis]+=(mean-source[i+axis])*amount*.65
      }
    }
  }
}
