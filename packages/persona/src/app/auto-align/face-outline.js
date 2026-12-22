import {HEAD} from '../../head/archive.js'

// The detector's nose and chin points can be inside or outside the
// silhouette in profile. Look for a coherent background-to-face edge
// near each prediction, sampling in the original (unrotated) photo.
export function profileEdges({points,photo},angle){
  if(!photo)return []
  const {data,width,height,ratio,reverse}=photo
  const sign=angle==='Right'?-1:1
  const scale=points[168].y-points[152].y
  if(scale*height<65||sign*(points[1].x-points[168].x)>-.025*scale)return []
  function pixel(x,y){
    const a=Math.floor((.5+x*(reverse?-1:1)/ratio)*width)
    const b=Math.floor((.5-y)*height)
    return a<0||b<0||a>=width||b>=height?-1:4*(b*width+a)
  }
  const distance=(i,j)=>Math.hypot(data[i]-data[j],data[i+1]-data[j+1],data[i+2]-data[j+2])
  const out=[]
  function trace(x,y,dx,dy,region,range){
    const radius=Math.max(1,Math.round(scale*height*.009))
    const extent=Math.round(range*scale*height)
    const at=t=>pixel(x+dx*t/height,y+dy*t/height)
    let best=0,hit
    for(let t=-extent;t<=extent;t++){
      const a=at(t-radius),b=at(t+radius)
      if(a<0||b<0)continue
      const contrast=distance(a,b)
      if(contrast<28)continue
      const far=at(t-3*radius),near=at(t+3*radius)
      if(far<0||near<0)continue
      const score=(contrast-.45*distance(far,a)-.15*distance(b,near))/(1+(t/extent)**2)
      if(score>best){best=score;hit=t}
    }
    if(best>24)out.push({x:x+hit*dx/height,y:y+hit*dy/height,region})
  }
  const path=[9,8,168,6,197,195,5,4,1,2,164,0,13,17,200,199,175,152]
  for(let i=1;i<path.length;i++){
    const a=points[path[i-1]],b=points[path[i]]
    if(!a.confidence||!b.confidence||a.y<=b.y)continue
    const count=Math.ceil((a.y-b.y)/scale*36)
    const region=i<=2?'brow':i<=9?'nose':i<=13?'mouth':'chin'
    for(let j=0;j<count;j++){
      const t=(j+.5)/count
      trace(a.x+t*(b.x-a.x),a.y+t*(b.y-a.y),sign,0,region,.115)
    }
  }
  const base=points[152]
  for(let i=0;i<12;i++)trace(base.x+sign*i*.031*scale,base.y,0,1,'under',.105)
  return out.filter(p=>out.some(q=>p!==q&&p.region===q.region&&Math.hypot(p.x-q.x,p.y-q.y)<.064*scale))
}

const oval=[93,132,58,172,136,150,149,176,148,152,377,400,378,379,365,397,288,361,323]
// Refine the detector's front oval along its normals. A strong local edge
// only counts if the skin side is consistent with the face interior and
// neighbouring scans agree. Fall back to the landmarks on occluded arcs.
export function frontEdges({points,photo}){
  const chain=oval.map(i=>points[i]).filter(p=>p?.confidence)
  const fallback=chain.map(p=>({...p,region:'jaw'}))
  if(!photo||chain.length!==oval.length)return fallback
  const {data,width,height,ratio,reverse}=photo
  const span=Math.hypot(chain[0].x-chain.at(-1).x,chain[0].y-chain.at(-1).y)*height
  if(span<95)return fallback
  const radius=Math.max(1,Math.round(.009*span)),limit=Math.round(.055*span)
  function color(x,y){
    const a=Math.floor((.5+x*(reverse?-1:1)/ratio)*width)
    const b=Math.floor((.5-y)*height)
    return a<0||b<0||a>=width||b>=height?-1:4*(b*width+a)
  }
  const dist=(i,j)=>Math.hypot(data[i]-data[j],data[i+1]-data[j+1],data[i+2]-data[j+2])
  const arc=[]
  for(let i=0;i<chain.length-1;i++){
    const a=chain[i],b=chain[i+1]
    const len=Math.hypot(b.x-a.x,b.y-a.y)
    if(len<1e-6)return fallback
    const dx=(a.y-b.y)/len/height,dy=(b.x-a.x)/len/height
    const steps=Math.ceil(len*height/(span*.03))
    for(let j=0;j<steps;j++){
      const t=(j+.5)/steps,x=a.x+t*(b.x-a.x),y=a.y+t*(b.y-a.y)
      const at=t=>color(x+dx*t,y+dy*t)
      let best=28,offset
      for(let d=-limit;d<=limit;d++){
        const near=at(d+radius),far=at(d-radius),inner=at(d+4*radius)
        if(Math.min(near,far,inner)<0)continue
        // Reject a shadow's *outer* edge when it doubles back to
        // the same tone as the face. It is not the jaw boundary.
        const score=(dist(inner,far)+dist(near,far)-1.15*dist(near,inner))*.5/(1+.18*(d/limit)**2)
        if(score>best){best=score;offset=d}
      }
      arc.push({x,y,dx,dy,offset})
    }
  }
  const reliable=arc.map(({offset},i)=>offset!=null&&arc.slice(Math.max(0,i-2),i+3)
    .filter(p=>p.offset!=null&&Math.abs(p.offset-offset)<=radius*2).length>=2)
  if(reliable.filter(Boolean).length<arc.length*.55)return fallback
  return arc.map(({x,y,dx,dy,offset},i)=>{
    const nearby=[]
    for(let j=Math.max(0,i-2);j<=Math.min(arc.length-1,i+2);j++)
      if(reliable[j])nearby.push(arc[j].offset)
    nearby.sort((a,b)=>a-b)
    const median=nearby[nearby.length>>1]
    const d=nearby.length<2 ? 0 : reliable[i] ? .6*offset+.4*median : median
    return {x:x+d*dx,y:y+d*dy,region:'jaw',observed:reliable[i]}
  })
}

export function faceOutline(body,angle,detection){
  const front=angle==='Front'
  const samples=front?frontEdges(detection):profileEdges(detection,angle)
  if(samples.length<9)return
  // An isolated hair or lip edge cannot establish head pitch.
  if(!front&&(!samples.some(s=>s.region==='nose')||
    !samples.some(s=>s.region==='chin'||s.region==='under')))return
  // Extract the projected skin silhouette, independent of hair, clothes
  // and shading. Crop in bind space so the throat and ears cannot define
  // the lower face. Both sides of the mesh can contribute in profile.
  const {anchor,triangles}=body
  const ids=[],include=new Uint8Array(HEAD),edges=[]
  for(let i=0;i<HEAD;i++){
    const x=anchor[3*i],y=anchor[3*i+1],z=anchor[3*i+2]
    // In front view the jaw turns under toward the neck. Follow the
    // mandible back from the chin pad to each angle in template space.
    const back=front?Math.max(.037,.092-.85*Math.abs(x)):.051
    if(y<1.473||y>1.68||z<back)continue
    ids.push(i);include[i]=1
  }
  for(let k=0;k<triangles.length;k+=3){
    const a=triangles[k],b=triangles[k+1],c=triangles[k+2]
    if(include[a]&&include[b]&&include[c])edges.push(a,b,b,c,c,a)
  }
  const xy=new Float64Array(2*HEAD)
  // Trace at submillimetre row intervals in the current camera plane.
  // A point is matched normal to the outline, including around the tip
  // and along the underside of the chin, rather than to a fixed vertex.
  const n=420,step=.0006
  const low=new Float64Array(n),high=new Float64Array(n),bottom=new Float64Array(n)
  function slice(i,j,u,v,lo,hi){
    if(i===j)return
    const rate=(v-u)/(j-i),end=Math.min(n-1,Math.max(i,j))
    for(let k=Math.max(0,Math.ceil(Math.min(i,j)));k<=end;k++){
      const value=u+rate*(k-i)
      if(value<lo[k])lo[k]=value
      if(hi&&value>hi[k])hi[k]=value
    }
  }
  function measure(m,point,transform){
    const mid=point(m.positions,17148)
    const ox=mid.x-n*step/2,oy=mid.y-n*step/2
    low.fill(Infinity);high.fill(-Infinity);bottom.fill(Infinity)
    for(const i of ids){
      const p=point(m.positions,i)
      xy[2*i]=(p.x-ox)/step;xy[2*i+1]=(p.y-oy)/step
    }
    for(let i=0;i<edges.length;i+=2){
      const a=2*edges[i],b=2*edges[i+1]
      slice(xy[a+1],xy[b+1],xy[a],xy[b],low,high)
      slice(xy[a],xy[b],xy[a+1],xy[b+1],bottom)
    }
    return samples.map(sample=>{
      const target=transform(sample)
      const x=(target.x-ox)/step,y=(target.y-oy)/step
      const right=front?x>n/2:angle==='Right'
      let best=50**2,delta=50
      function nearest(side,along,across,sign){
        const row=Math.round(along)
        for(let j=Math.max(1,row-51);j<=Math.min(n-1,row+51);j++){
          const u=side[j-1],v=side[j]
          // A large gap is a jump across an occlusion. The perpendicular
          // scan covers the chin where a horizontal scan misses the turn.
          if(!Number.isFinite(u+v)||Math.abs(v-u)>6)continue
          const a=across-u,b=along-j+1,dx=v-u
          const t=Math.max(0,Math.min(1,(a*dx+b)/(dx*dx+1)))
          const d=(a-t*dx)**2+(b-t)**2
          if(d<best){
            best=d
            delta=Math.sqrt(d)*(a-b*dx<0?-sign:sign)
          }
        }
      }
      nearest(right?high:low,y,x,right?-1:1)
      if(sample.region==='under'||sample.region==='chin'||sample.region==='jaw')
        nearest(bottom,x,y,1)
      return delta*step*1000
    })
  }
  return {samples,measure}
}
