// An image-space objective for the actual strand renderer. As in EMS
// (Li et al., 2023) and Im2Haircut (Sklyarova et al., 2025), keep matte,
// flow and extent distinct. Here we infer no unobserved 3D fibre directions.
// A structure tensor measures the direction of visible markings modulo pi.
const clamp=(x,l=0,h=1)=>Math.max(l,Math.min(h,x))
const square=x=>x*x
const lum=(r,g,b)=>.28*r+.57*g+.15*b
const mean=a=>a.reduce((s,v)=>s+v,0)/Math.max(1,a.length)
const median=a=>a.sort((x,y)=>x-y)[a.length>>1]
const count=44,half=24,rows=2*half+1,cols=5
const samples=rows*cols

// The detector's outer landmarks frequently fall below the actual tip.
// Use confident sections to predict its height and continue the search
// beyond the original projection. No candidate groom determines this mask.
function height(seed,trace,u,span){
  const rows=trace.filter(p=>Math.abs(p.u-u)<.09*span)
  if(rows.length)return median(rows.map(p=>p.y))
  const [a,,,d,e]=seed
  if(Math.abs(u-a[0])<.05*span)return a[1]
  if(Math.abs(u-e[0])<.1*span)return d[1]
  const close=seed.slice(0,4).sort(([x],[y])=>Math.abs(x-u)-Math.abs(y-u))
  return mean(close.slice(0,2).map(p=>p[1]))
}

function section(frame,trace,side,i){
  const span=frame.span,seed=frame.seed[side],sign=side?1:-1
  const center=.5*(frame.seed[0][0][0]+frame.seed[1][0][0])
  const u=center+sign*span*(.07+.014*i)
  const v=height(seed,trace,u,span)
  const indices=[]
  // Include the skin on both sides of a wide band. Otherwise a dark edge
  // inside the hair becomes the illumination estimate and hides its core.
  const nearest=trace.filter(p=>Math.abs(p.u-u)<span*.025)
  const width=nearest.length?mean(nearest.map(p=>p.width)):0
  const pitch=Math.max(span/300,width/28)
  for(let j=-half;j<=half;j++)for(let x=-2;x<=2;x++){
    const [a,b]=frame.image(u+sign*x*pitch,v+j*pitch)
    indices.push(Math.round(a),Math.round(b))
  }
  const radius=nearest.length?Math.max(11,width/pitch*.65+4):18
  return {i,u,v,indices,visible:nearest.length>0,radius,broad:width>.092*span}
}

function index(section,{width,height,x=0,y=0}){
  const {indices}=section,ids=new Int32Array(samples)
  for(let j=0;j<samples;j++){
    const a=indices[2*j]-x,b=indices[2*j+1]-y
    if(a<0||b<0||a>=width||b>=height)return
    ids[j]=4*(a+width*b)
  }
  return ids
}
function levels(data,ids){
  const line=new Float64Array(rows),chroma=new Float64Array(rows)
  for(let j=0;j<samples;j++){
    const k=ids[j],r=data[k],g=data[k+1],b=data[k+2]
    const y=(j/cols)|0
    line[y]+=lum(r,g,b)/cols
    chroma[y]+=(r-g)/(r+g+24)/cols
  }
  // Find a continuous patch above and below, avoiding scattered highlights,
  // and avoid using the eyelashes as the lower illumination sample.
  const shoulder=(a,b)=>{
    let max=-1,at=0
    for(let i=a;i<=b;i++){
      const level=(line[i-1]+line[i]+line[i+1])/3
      if(level>max){max=level;at=i}
    }
    return {y:at,l:max,c:chroma[at]}
  }
  const top=shoulder(1,half-11),bottom=shoulder(half+11,rows-2)
  const skin=.5*(top.l+bottom.l)
  return {line,top,bottom,skin,chroma}
}
function confidence({line,top,bottom,skin,chroma},visible){
  const ratio=Math.min(top.l,bottom.l)/Math.max(1,top.l,bottom.l)
  if(ratio<.56||skin<30)return 0
  const c=.5*(top.c+bottom.c)
  if(c>.255||c<-.085)return 0
  let dark=0
  for(let j=half-12;j<=half+12;j++){
    if(chroma[j]>Math.max(.23,c+.092))return 0
    if(line[j]<skin*.69)dark++
  }
  if(dark>21&&!visible)return 0
  return visible?1:.77*clamp((ratio-.56)/.22)
}

// Negative normalized gradient covariance gives a sign-free tangent field.
// Suppress smooth shading and the horizontal outline of the entire brow.
export function strandFlow(values,weights,w,h){
  let a=0,b=0,d=0,m=0
  for(let y=2;y<h-2;y++)for(let x=1;x<w-1;x++){
    const i=x+y*w,s=weights[y]
    const dx=values[i+1]-values[i-1]
    const dy=values[i+w]-values[i-w]
    const k=s/(1+(dx*dx+dy*dy)/6400)
    a+=k*(dy*dy-dx*dx)
    b-=k*2*dx*dy
    d+=k*(dx*dx+dy*dy)
    m+=s
  }
  return [a/(d+25*m+1),b/(d+25*m+1),Math.sqrt(d/(m+1))]
}
function measure(data,ids,{line,top,bottom,skin},radius){
  const matte=new Float64Array(rows),band=new Float64Array(12)
  let mass=0,y=0,yy=0,best=0,r=0,g=0,b=0,weight=0
  const values=new Float64Array(samples)
  for(let j=1;j<rows-1;j++){
    const t=clamp((j-top.y)/(bottom.y-top.y))
    const clean=top.l*(1-t)+bottom.l*t
    const intensity=(line[j-1]+2*line[j]+line[j+1])*.25
    let d=clamp(1-intensity/Math.max(clean,1),0,.88)
    d*=clamp((radius-Math.abs(j-half))/4)
    const w=clamp((d-.045)*1.09)
    band[Math.floor(j/4)]+=w/4
    matte[j]=w
    mass+=w
    y+=w*(j-half)
    yy+=w*square(j-half)
    best=Math.max(best,w)
    for(let x=0;x<cols;x++){
      const k=ids[j*cols+x],red=data[k],green=data[k+1],blue=data[k+2]
      values[j*cols+x]=lum(red,green,blue)
      const a=w*w
      r+=a*red;g+=a*green;b+=a*blue;weight+=a
    }
  }
  y/=mass+.001
  const width=Math.sqrt(Math.max(0,yy/(mass+.001)-y*y))
  const flow=strandFlow(values,matte,cols,rows)
  const rgb=[r,g,b].map(x=>x/(weight+.001))
  return {mass,y,width,best,band,flow,rgb,skin}
}

export function browTarget(photo,frame,traces){
  const sides=traces.map((trace,i)=>Array.from({length:count},(_,j)=>{
    const q=section(frame,trace,i,j),ids=index(q,photo)
    if(!ids)return
    const f=levels(photo.data,ids)
    const w=confidence(f,q.visible)
    if(w<.08)return
    const goal=measure(photo.data,ids,f,q.radius)
    if(!q.visible&&j>37&&goal.mass<.35&&f.skin<60)return
    return {...q,w,goal}
  }).filter(Boolean))
  // An occluded side with a few stray shadow bands must exert no
  // influence on shared color, length or opacity.
  const support=sides.map(side=>side.filter(p=>p.visible&&p.goal.mass>1).length)
  for(let i=0;i<2;i++)if(support[i]<4)sides[i]=[]
  const all=sides.flat()
  if(!all.length)return
  const xs=all.flatMap(q=>q.indices.filter((_,i)=>!(i%2))),ys=all.flatMap(q=>q.indices.filter((_,i)=>i%2))
  const x=Math.min(...xs),y=Math.min(...ys)
  const rect={x,y,width:Math.max(...xs)-x+1,height:Math.max(...ys)-y+1}
  const strands=all.filter(p=>p.visible&&p.goal.mass>2)
  const pigment=[0,1,2].map(k=>median(strands.map(p=>p.goal.rgb[k]/p.goal.skin))||.5)
  const color=pigment.map(x=>Math.round(clamp(x*100,12,155)))
  function prepare(background){
    for(const q of all){
      q.ids=index(q,rect)
      const {top,bottom}=levels(background.data,q.ids)
      if(Math.min(top.l,bottom.l)<24)q.w=0
    }
  }
  function compare(image,inspect=false){
    const parts=[],details=[]
    let total=0
    for(const side of sides){
      const r=[],values=[]
      for(const q of side){
        const a=q.goal,b=measure(image.data,q.ids,levels(image.data,q.ids),q.radius)
        const w=Math.sqrt(q.w)*(q.i<10?1.25:1)
        const seen=w*clamp(Math.min(a.mass,b.mass)/2)
        for(let j=0;j<a.band.length;j++)r.push(w*(b.band[j]-a.band[j])*6)
        r.push(w*(b.mass-a.mass)*.45,seen*(b.y-a.y)*.56,seen*(b.width-a.width)*.52,w*(b.best-a.best)*3)
        const energy=lum(...b.rgb),goal=lum(...a.rgb)
        for(let i=0;i<3;i++){
          r.push(seen*(b.rgb[i]/Math.max(b.skin,30)-a.rgb[i]/a.skin)*3)
          r.push(seen*(b.rgb[i]/Math.max(energy,20)-a.rgb[i]/Math.max(goal,20))*6)
        }
        const [x,y,e]=a.flow,[X,Y,E]=b.flow
        r.push(seen*(X-x)*1.6,seen*(Y-y)*1.6,seen*(E-e)*.048)
        if(inspect)values.push({i:q.i,w:q.w,u:q.u,v:q.v,ref:a,draw:b})
      }
      parts.push(r)
      details.push(values)
      for(const v of r)total+=v*v
    }
    return {parts,total,details}
  }
  return {sides,rect,support,color,prepare,compare}
}
