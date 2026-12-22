// Detector points only seed the search. Measure a dark narrow ridge flanked
// by skin on both sides, in a frame that follows the roll of the eyes.
const chains=[
  [[107,66,105,63,70],[55,65,52,53,46]],
  [[336,296,334,293,300],[285,295,282,283,276]]
]
const clamp=x=>Math.max(0,Math.min(1,x))
const median=a=>a.sort((a,b)=>a-b)[a.length>>1]
export function browFrame({photo,points,retry}){
  const {width:w,height:h,ratio,reverse}=photo
  const pixel=({x,y})=>[(.5+(reverse?-1:1)*x/ratio)*w-.5,(.5-y)*h-.5]
  const p=points.map(pixel),[x,y]=p[retry?263:33],[a,b]=p[retry?33:263]
  const span=Math.hypot(a-x,b-y),c=(a-x)/span,s=(b-y)/span
  const local=([u,v])=>[(u-x)*c+(v-y)*s,(v-y)*c-(u-x)*s].map((n,i)=>i&&reverse?-n:n)
  const image=(u,v)=>[x+c*u-s*(reverse?-v:v),y+s*u+c*(reverse?-v:v)]
  const seed=chains.map((_,i)=>{
    const [top,bottom]=chains[retry?1-i:i]
    return top.map((id,j)=>{
      const t=local(p[id]),d=local(p[bottom[j]])
      return [(t[0]+d[0])/2,(t[1]+d[1])/2]
    })
  })
  return {span,seed,local,image,pixel}
}
export function traceBrow(photo,frame,index,wide=false){
  const {data,width,height}=photo,{image,span}=frame
  if(span<86)return []
  const seed=frame.seed[index],radius=Math.max(1,Math.round(span*.005))
  const rows=[]
  function read(u,v){
    const rgb=[0,0,0]
    for(let dx=-radius;dx<=radius;dx++){
      const [x,y]=image(u+dx,v)
      if(x<0||y<0||x>=width-1||y>=height-1)return null
      const k=4*(Math.round(x)+Math.round(y)*width)
      for(let i=0;i<3;i++)rgb[i]+=data[k+i]/(2*radius+1)
    }
    const [r,g,b]=rgb
    return {l:.28*r+.57*g+.15*b,chroma:(r-g)/(r+g+24)}
  }
  for(let i=0;i<=32;i++){
    const j=Math.min(3,i>>3),t=i/8-j
    const [u,v]=seed[j].map((a,k)=>a+(seed[j+1][k]-a)*t)
    const r=Math.ceil(span*(wide?.1:.072)),col=Array.from({length:r*2+1},(_,k)=>read(u,v+k-r))
    if(col.some(a=>!a))continue
    const side=Math.max(2,Math.round(span*.014))
    // Use the best continuous skin window above the guide. A fringe may
    // leave just a few pixels of clean forehead directly above the brow.
    const best=(lo,hi)=>{
      let start=lo,score=-1
      for(let k=lo;k<=hi-side;k++){
        const floor=Math.min(...col.slice(k,k+side).map(p=>p.l))
        if(floor>score){start=k;score=floor}
      }
      return start
    }
    const top=best(0,r-side),bottom=best(r+side,col.length)
    const up=col.slice(top,top+side),down=col.slice(bottom,bottom+side)
    const above=median(up.map(p=>p.l)),below=median(down.map(p=>p.l))
    // A fringe usually joins a dark mass above. Coloured locks have a
    // chroma jump relative to the neighboring skin even when narrow.
    if(Math.min(above,below)<.63*Math.max(above,below))continue
    const skin=median([...up,...down].map(p=>p.chroma))
    const lum=col.map((p,k)=>(col[Math.max(0,k-1)].l+2*p.l+col[Math.min(k+1,2*r)].l)/4)
    let k=top+side
    for(let z=top+side;z<bottom;z++)if(lum[z]+Math.abs(z-r)*.45<lum[k]+Math.abs(k-r)*.45)k=z
    const level=Math.min(above,below),contrast=level-lum[k]
    if(contrast<Math.max(12,.13*level)||Math.abs(k-r)>.046*span)continue
    const edge=level-.38*contrast
    let lo=k,hi=k
    while(lo>0&&lum[lo-1]<edge)lo--
    while(hi<2*r&&lum[hi+1]<edge)hi++
    const thickness=hi-lo+1
    if(lo<top+side-1||hi>bottom||thickness<.012*span||thickness>(wide?.148:.092)*span)continue
    if(col.slice(lo,hi+1).some(p=>p.chroma>skin+.129))continue
    const y=v+(lo+hi)/2-r
    if(Math.abs(y-v)>.043*span)continue
    rows.push({i,u,y,width:thickness,weight:clamp(contrast/(level*.38))})
  }
  // Require a coherent trace rather than connecting isolated dark flecks.
  const clean=rows.filter(p=>rows.filter(q=>Math.abs(q.i-p.i)<=3&&Math.abs(q.y-p.y)<.024*span).length>=4)
  if(wide)return clean
  // For exceptionally broad brows the narrow window ends inside the hair.
  // Require a continuous stretch of wide evidence bracketed by bare skin
  // instead of accepting a stray lock that joins the brow from above.
  const extended=traceBrow(photo,frame,index,true)
  let run=0
  for(const [k,p] of extended.entries()){
    run=p.width>.092*span?(extended[k-1]?.i===p.i-1?run+1:1):0
    if(run>=6)return extended
  }
  return clean
}
