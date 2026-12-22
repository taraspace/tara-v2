// Both detector paths return the same editable screen-space trace. The face
// model supplies a search region, not a trusted classification of contact.
const rings={
  upper:[61,185,40,39,37,0,267,269,270,409,291],
  innerUpper:[61,78,191,80,81,82,13,312,311,310,415,308,291],
  innerLower:[61,78,95,88,178,87,14,317,402,318,324,308,291],
  lower:[61,146,91,181,84,17,314,405,321,375,291]
}
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v))
const average=(a,b)=>(a+b)/2
const invalid=()=>Error('No reliable lip outline. Crop closely around one mouth with both corners visible, or mark the lips by hand.')
function at(line,x){
  for(let i=1;i<line.length;i++){
    const [a,b]=line[i-1],[c,d]=line[i]
    if(c>=x&&c>a)return b+(d-b)*clamp((x-a)/(c-a),0,1)
  }
  return line.at(-1)[1]
}
function faceSeed(points,w,h){
  const visible=i=>points?.[i]?.confidence&&Number.isFinite(points[i].x+points[i].y)
  if(!points||Object.values(rings).flat().some(i=>!visible(i)))return
  const point=i=>[w/2+h*points[i].x,h*(.5-points[i].y)]
  const seed=Object.fromEntries(Object.entries(rings).map(([key,ids])=>{
    const line=ids.map(point)
    if(line[0][0]>line.at(-1)[0])line.reverse()
    return [key,line]
  }))
  const [a,b]=seed.upper[0],[c,d]=seed.upper.at(-1)
  if(c-a<20||Math.abs(b-d)>.75*(c-a))return
  const eyes=[33,263].sort((a,b)=>points[a]?.x-points[b]?.x)
  if(eyes.every(visible)){
    const [[x,y],[u,v]]=eyes.map(point),eyeWidth=Math.hypot(u-x,v-y)
    const eyeCenter=[average(x,u),average(y,v)]
    if(eyeWidth>c-a&&eyeWidth<4*(c-a)&&average(b,d)-eyeCenter[1]>.3*eyeWidth)
      seed.face={eyeWidth,eyeCenter,eyeAngle:Math.atan2(v-y,u-x)}
  }
  return seed
}

// Lip pigment often suppresses green relative to red and blue. Compare against
// the surrounding crop instead of using a fixed skin color or luminance.
function cropSeed(w,h,color){
  const sample=[]
  for(let i=0;i<color.length;i+=7)sample.push(color[i])
  sample.sort((a,b)=>a-b)
  const base=sample[Math.floor(.5*sample.length)],high=sample[Math.floor(.95*sample.length)]
  if(high-base<.055)throw invalid()
  const threshold=base+.45*(high-base)
  const queue=new Int32Array(w*h),seen=new Uint8Array(w*h)
  const regions=[]
  for(let i=0;i<color.length;i++){
    if(color[i]<threshold||seen[i])continue
    let lo=w,hi=0,top=h,bottom=0,n=0
    const push=k=>{
      if(color[k]>=threshold&&!seen[k]){queue[n++]=k;seen[k]=1}
    }
    push(i)
    for(let j=0;j<n;j++){
      const k=queue[j],x=k%w,y=(k-x)/w
      lo=Math.min(lo,x);hi=Math.max(hi,x);top=Math.min(top,y);bottom=Math.max(bottom,y)
      if(x)push(k-1)
      if(x<w-1)push(k+1)
      push(k-w);push(k+w)
    }
    const width=hi-lo,height=bottom-top
    if(width<Math.max(28,w*.22)||height<width*.075||height>width*.88||n<.012*w*h||
      lo<1||hi>=w-1||top<1||bottom>=h-1||n>.95*(width+1)*(height+1))continue
    const value=n/(1+Math.hypot((lo+hi)/w-1,(top+bottom)/h-1))
    regions.push({lo,hi,top,bottom,value})
  }
  const [best,second]=regions.sort((a,b)=>b.value-a.value)
  if(!best)throw invalid()
  // A dark contact line may completely disconnect the two pigment bands.
  if(second){
    const width=best.hi-best.lo
    const top=Math.min(best.top,second.top),bottom=Math.max(best.bottom,second.bottom)
    if(Math.abs(best.lo-second.lo)<.12*width&&Math.abs(best.hi-second.hi)<.12*width&&bottom-top<.8*width){
      best.lo=Math.min(best.lo,second.lo);best.hi=Math.max(best.hi,second.hi)
      best.top=top;best.bottom=bottom
    }else if(second.value>.65*best.value)throw invalid()
  }
  return best
}
function photoFields({width:w,height:h,data}){
  const color=new Float32Array(w*h),light=new Float32Array(w*h)
  for(let i=0;i<w*h;i++){
    const k=i*4,r=data[k],g=data[k+1],b=data[k+2]
    color[i]=data[k+3]<128?0:clamp((r+b-2*g)/(r+35),-.35,.9)
    light[i]=(.4*r+.45*g+.15*b)/255
  }
  return {color,light}
}
function tracePixels(photo,seed){
  const {width:w,height:h}=photo,{color,light}=photoFields(photo)
  const crop=seed?null:cropSeed(w,h,color)
  const [x0,y0]=seed?seed.upper[0]:[crop.lo,0],[x1,y1]=seed?seed.upper.at(-1):[crop.hi,0]
  const span=x1-x0,step=Math.max(1,Math.round(.013*span))
  function read(field,x,y){
    const row=clamp(Math.round(y),0,h-1)*w,col=clamp(Math.round(x),0,w-1)
    return (field[row+col]*2+field[row+Math.max(0,col-step)]+field[row+Math.min(w-1,col+step)])*.25
  }
  function peak(y0,y1,fn){
    let score=-Infinity,best=y0
    for(let y=Math.max(0,Math.round(y0));y<=Math.min(h-1,Math.round(y1));y++){
      const value=fn(y)
      if(value>score){best=y;score=value}
    }
    return best
  }
  function tip(x,y,dir){
    const col=x+dir*.012*span
    return peak(seed?y-.075*span:crop.top,seed?y+.075*span:crop.bottom,j=>
      -read(light,col,j)+.4*read(color,col,j)-(seed?10*((j-y)/span)**2:0))
  }
  const a=tip(x0,y0,1),b=tip(x1,y1,-1)
  if(Math.abs(b-a)>span*.75)throw invalid()
  const columns=[]
  let enamelSeen=false
  for(let i=1;i<32;i++){
    const t=i/32,x=x0+t*span,line=a+(b-a)*t
    const c=y=>read(color,x,y),l=y=>read(light,x,y)
    let top,bottom,mid
    if(seed){
      top=at(seed.upper,x);bottom=at(seed.lower,x)
      mid=average(at(seed.innerUpper,x),at(seed.innerLower,x))
    }else{
      const arc=Math.pow(4*t*(1-t),.75)
      top=line+(crop.top-average(a,b))*arc
      bottom=line+(crop.bottom-average(a,b))*arc
      mid=top+.54*(bottom-top)
    }
    const half=Math.max(step,Math.min(.11*span,.4*(bottom-top)))
    // Follow the dark groove or aperture, rewarding a bright rise below it.
    // A shadow below the lower shelf must not be chosen as the lip line.
    const seam=peak(mid-half,mid+half,y=>
      -l(y)+.42*(l(y+2*step)-l(y-step))-4*((y-mid)/span)**2)
    const radius=Math.min(span*(seed ? .09 : .14),Math.max(3*step,.55*(bottom-top)))
    function rim(estimate,sign){
      const start=sign>0?estimate-radius:Math.max(seam+step,estimate-radius)
      const end=sign>0?Math.min(seam-step,estimate+radius):estimate+radius
      const d=step*sign*1.5
      const v=peak(start,end,y=>.65*(c(y+d)-c(y-d))+.35*(c(y+sign)-c(y-sign))+
        .18*(l(y-d)-l(y+d))-10*((y-estimate)/span)**2)
      // Broad, feathery color changes can extend beyond the lip near the
      // corners. Localize the border on the pigment side of a diffuse edge,
      // leaving sharp transitions in place.
      const spread=Math.max(0,c(v+d)-c(v-d))
      const narrow=Math.max(0,c(v+sign)-c(v-sign))
      const softness=clamp(1-narrow/Math.max(.02,spread),0,1)
      const inset=step*softness*(.45+1.25*Math.abs(2*t-1))
      return clamp(v+sign*inset,0,h-1)
    }
    top=Math.min(rim(top,1),seam);bottom=Math.max(rim(bottom,-1),seam)
    const contrast=average(c(top+step)-c(top-2*step),c(bottom-step)-c(bottom+2*step))
    // The shelf can cast a warm shadow whose chroma only fades several
    // pixels below the physical rim. Prefer a nearby steep fall in light
    // when the brightest part of the lower lip precedes that shadow.
    const shelf=peak(Math.max(bottom-5*step,seam+.6*(bottom-seam)),bottom,
      y=>l(y-step)-l(y+step))
    if(l(shelf-step)-l(shelf+step)>.13&&l(bottom+3*step)>l(shelf+step)-.03)
      bottom=Math.min(bottom,shelf+step*.5)
    const upper=l(average(seam,top)),lower=l(average(seam,bottom))
    // A thin contact shadow is not evidence of an open mouth. Look for a
    // broad, dark interval relative to the lip on *both* sides of the gap.
    const threshold=.74*Math.min(upper,lower)
    let up=seam,down=seam
    while(up>top+step&&l(up-1)<threshold)up--
    while(down<bottom-step&&l(down+1)<threshold)down++
    // A tooth can divide the cavity into two dark areas. Check the central
    // interval for neutral highlights without accepting small gloss flecks.
    const enamel=y=>l(y)>.62&&Math.abs(c(y))<.085
    const center=Math.round(mid)
    if(enamel(center)&&center>top+step&&center<bottom-step){
      let lo=center,hi=center
      while(lo>top+step&&enamel(lo-1))lo--
      while(hi<bottom-step&&enamel(hi+1))hi++
      if(hi-lo>=2*step){
        enamelSeen=true
        up=lo;down=hi
        while(up>top+step&&l(up-1)<threshold)up--
        while(down<bottom-step&&l(down+1)<threshold)down++
      }
    }
    const rise=clamp((l(seam+2*step)-l(seam)-.16)*4,0,1)
    const contact=clamp(seam+.5*step*rise,top,bottom)
    // A graded contact shadow can be wide at its shoulders but narrow at
    // half depth. Count contiguous dark pixels relative to this column's
    // own lip tone, so a dark aperture still survives in low light.
    let core=0
    if(seed&&down-up>span*.045){
      let floor=threshold,run=0
      for(let y=up;y<=down;y++)floor=Math.min(floor,l(y))
      const halfDepth=average(threshold,floor)
      for(let y=up;y<=down;y++){
        run=l(y)<=halfDepth?run+1:0
        core=Math.max(core,run-1)
      }
    }
    columns.push({x,top,bottom,contact,up,down,contrast,core})
  }
  const clear=columns.filter(p=>p.contrast>.045).length/columns.length
  const wide=columns.filter(p=>p.down-p.up>span*.045)
  // Only favor contact if both sources agree. Keep visible teeth, a
  // sustained dark core, parted landmarks and unseeded crops unchanged.
  const checkContact=!!seed&&wide.length>=5&&!enamelSeen&&
    wide.every(p=>at(seed.innerLower,p.x)-at(seed.innerUpper,p.x)<.02*span)&&
    wide.filter(p=>p.core>Math.min(.04*span,.65*(p.down-p.up))).length<5
  const open=wide.length>=5&&!checkContact
  const thickness=columns.reduce((sum,p)=>sum+p.bottom-p.top,0)/columns.length
  if(thickness<.055*span||thickness>.65*span||(!seed&&clear<.18))throw invalid()
  const out={source:seed?'Face landmarks':'Mouth crop',confidence:clamp((seed ? .56 : .32)+.37*clear,0,.95)}
  if(seed?.face)out.face=seed.face
  if(checkContact)out.checkContact=true
  for(const [key,field] of Object.entries({upper:'top',innerUpper:open?'up':'contact',innerLower:open?'down':'contact',lower:'bottom'})){
    const path=out[key]=[[x0,a]]
    for(let i=1;i<columns.length;i+=2){
      const m=columns[i]
      const y=.5*m[field]+.25*(columns[i-1][field]+columns[i+1][field])
      path.push([m.x,y])
    }
    path.push([x1,b])
  }
  // At an oblique corner the darkest pixel can belong to the upper
  // outline. Correct an implausible reversal only if the last two
  // segments agree on the direction in which the seam approaches it.
  if(seed&&!open){
    for(const sign of [-1,1]){
      const p=sign<0?out.innerUpper:[...out.innerUpper].reverse()
      const d=p[1][1]-p[2][1],e=p[2][1]-p[3][1],jump=p[0][1]-p[1][1]
      if(d*e>0&&d*jump<0&&Math.abs(jump)>.024*span){
        const y=clamp(p[1][1]+.2*d,p[0][1]-.055*span,p[0][1]+.055*span)
        for(const k of Object.keys(rings))out[k].at(sign<0?0:-1)[1]=clamp(y,0,h-1)
      }
    }
  }
  return out
}
export function traceLipPixels(photo,points){
  if(!photo?.data||photo.width<32||photo.height<16||photo.data.length!==photo.width*photo.height*4)
    throw invalid()
  return tracePixels(photo,faceSeed(points,photo.width,photo.height))
}
export async function detectLips(image){
  await image.decode?.()
  const w=image.naturalWidth||image.width,h=image.naturalHeight||image.height
  if(!(w>=32&&h>=16))throw invalid()
  const scale=Math.min(1,1280/Math.max(w,h))
  const canvas=document.createElement('canvas')
  canvas.width=Math.round(w*scale);canvas.height=Math.round(h*scale)
  if(canvas.width<32||canvas.height<16)throw invalid()
  const g=canvas.getContext('2d')
  g.drawImage(image,0,0,canvas.width,canvas.height)
  // Tight mouth crops have no face. Offline model loading failures should
  // still leave local color detection and manual tracing available.
  const detection=await import('../app/auto-align/detect.js').then(m=>m.detect(image,true)).catch(()=>null)
  if(detection?.error==='Crop to one person')throw Error('Choose a photograph showing just one person.')
  const result=traceLipPixels(g.getImageData(0,0,canvas.width,canvas.height),detection?.points)
  const sx=w/canvas.width,sy=h/canvas.height
  for(const key of Object.keys(rings))for(const p of result[key]){p[0]*=sx;p[1]*=sy}
  if(result.face){
    result.face.eyeWidth*=sx
    result.face.eyeCenter[0]*=sx;result.face.eyeCenter[1]*=sy
  }
  return result
}
