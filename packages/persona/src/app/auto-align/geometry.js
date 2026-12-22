// Both sets of points use y up. Fit camera-plane translation and scale as
// nuisance variables, so a smaller photo cannot make a person shorter.
export function register(rows,face){
  let sx=0,sy=0,tx=0,ty=0,sum=0
  for(const {photo:p,model:q,weight:w} of rows){
    sx+=w*p.x;sy+=w*p.y;tx+=w*q.x;ty+=w*q.y;sum+=w
  }
  sx/=sum;sy/=sum;tx/=sum;ty/=sum
  let dot=0,cross=0,energy=0
  for(const {photo:p,model:q,weight:w} of rows){
    const x=p.x-sx,y=p.y-sy,u=q.x-tx,v=q.y-ty
    dot+=w*(x*u+y*v)
    cross+=w*(x*v-y*u)
    energy+=w*(x*x+y*y)
  }
  const angle=face?Math.atan2(cross,dot):0
  const c=Math.cos(angle),s=Math.sin(angle)
  const height=(c*dot+s*cross)/energy
  const x=tx-height*(c*sx-s*sy),y=ty-height*(s*sx+c*sy)
  if(!(height>=.01&&height<=100&&Math.abs(x)<=100&&Math.abs(y)+height/2<=100))
    throw Error('Could not register this view. Check the angle and crop.')
  return {placement:face?{x,y,height,rotation:-angle*180/Math.PI}:{x,y:y-height/2,height},
    transform:p=>({x:x+height*(c*p.x-s*p.y),y:y+height*(s*p.x+c*p.y)})}
}

export const mix=(a,b,t=.5)=>({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t})
export function section(a,b,t){
  const x=b.x-a.x,y=b.y-a.y,len=Math.hypot(x,y)
  if(len<.015)return
  return {...mix(a,b,t),nx:y/len,ny:-x/len}
}

// Search both directions until the first background pixel. Cropped edges
// are unknown, never a zero-width section.
export function maskSpan(line,inside){
  return maskEdges(line,inside)?.width
}
export function maskEdges(line,inside){
  const {x,y,nx,ny}=line
  if(!inside(x,y))return
  const distances=[]
  for(const sign of [-1,1]){
    let i=1
    for(;i<1024;i++){
      const d=sign*i/1600
      const hit=inside(x+d*nx,y+d*ny)
      if(hit==null)return
      if(!hit)break
    }
    if(i===1024)return
    distances.push(sign*(i-.5)/1600)
  }
  return {lo:distances[0],hi:distances[1],width:distances[1]-distances[0]}
}

// Intersect the projected triangles with a line normal to a body segment.
// Keep only the connected interval containing the axis. Freeze barycentric
// edge samples during differentiation so silhouette changes cannot jump
// between fingers, clothes, or a neighbouring limb on a tiny slider probe.
export function meshSpan(line,xy,triangles){
  const {x,y,nx,ny}=line
  const sides=new Float32Array(xy.length/2)
  for(let i=0;i<sides.length;i++)sides[i]=(xy[2*i]-x)*ny-(xy[2*i+1]-y)*nx
  const intervals=[]
  function edge(a,b){
    const t=sides[a]/(sides[a]-sides[b])
    const u=xy[2*a]*(1-t)+xy[2*b]*t-x,v=xy[2*a+1]*(1-t)+xy[2*b+1]*t-y
    return {a,b,t,d:u*nx+v*ny}
  }
  for(let i=0;i<triangles.length;i+=3){
    const a=triangles[i],b=triangles[i+1],c=triangles[i+2]
    const A=sides[a]>0,B=sides[b]>0,C=sides[c]>0
    if(A===B&&B===C)continue
    const p=A!==B?edge(a,b):edge(a,c),q=B!==C?edge(b,c):edge(a,c)
    intervals.push(p.d<q.d?[p,q]:[q,p])
  }
  intervals.sort((a,b)=>a[0].d-b[0].d)
  let left,right
  for(const [lo,hi] of intervals){
    if(!right||lo.d>right.d+.001){
      if(right&&right.d>=0)break
      left=lo;right=hi
    }else if(hi.d>right.d)right=hi
  }
  if(!left||left.d>0||right.d<0)return
  return {left,right,nx,ny,width:right.d-left.d}
}

// Segmentation blurs the subject into the background. Refine each side
// against the high-resolution crop, falling back to the mask on weak
// contrast or outside the crop. Coordinates here are image heights.
export function refineEdge({crop,photo},x,y,sign){
  if(!photo||!crop)return x
  const {width,height,data,reverse}=photo
  const scale=height/crop.side,dir=reverse?-1:1
  const row=Math.floor(height/2-(y-crop.y)*scale)
  const center=width/2+dir*(x-crop.x)*scale
  const radius=Math.ceil(.005*scale)
  if(row<1||row>=height-1||center<radius+4||center>=width-radius-4)return x
  const distance=(a,b)=>Math.hypot(data[a]-data[b],data[a+1]-data[b+1],data[a+2]-data[b+2])
  let best=24,result=x
  for(let i=Math.round(center)-radius;i<=Math.round(center)+radius;i++){
    const outside=dir*sign
    let sum=0
    for(let j=row-1;j<=row+1;j++){
      const a=4*(j*width+i-(outside<0?1:0))
      sum+=distance(a+4*outside,a-8*outside)-.6*distance(a+4*outside,a+12*outside)
    }
    const score=sum/3/(1+((i-center)/radius)**2)
    if(score>best){best=score;result=x+dir*(i-center)/scale}
  }
  return result
}
