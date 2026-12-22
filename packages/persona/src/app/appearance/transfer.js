import {mapSize as N,packFaceMap} from '../../skin/face-map.js'

export const clamp=(x,a=0,b=1)=>Math.min(b,Math.max(a,x))
export const median=a=>quantile(a,.5)
export function quantile(values,f){
  if(!values.length)throw Error('Face outside the reference. Run Auto Align first.')
  return values.sort((a,b)=>a-b)[Math.floor((values.length-1)*f)]
}
const mm=180/N
export function location(i){return [(i%N+.5)*mm-90,(Math.floor(i/N)+.5)*mm-100]}

// Rasterize in the neutral head's frontal coordinates. Overlapping surfaces
// keep the outermost rest depth. Source coordinates come from the fitted mesh.
export function unwrap(body,project){
  const a=body.anchor,t=body.triangles
  const points=Array.from({length:24049},(_,id)=>{
    const x=(a[3*id]*1000+90)/mm-.5,y=(a[3*id+1]*1000-1500)/mm-.5
    const z=a[3*id+2]*1000
    if(z>43&&y>=-18&&y<N+18)return {x,y,z,...project(id)}
  })
  const fields=Array.from({length:5},()=>new Float32Array(N*N))
  const [depth,px,py,u,v]=fields
  for(let k=0;k<t.length;k+=3){
    const A=points[t[k]],B=points[t[k+1]],C=points[t[k+2]]
    if(!A||!B||!C)continue
    const x1=B.x-A.x,y1=B.y-A.y,x2=C.x-A.x,y2=C.y-A.y,det=x1*y2-x2*y1
    if(Math.abs(det)<1e-6)continue
    const left=Math.max(0,Math.ceil(Math.min(A.x,B.x,C.x))),right=Math.min(N-1,Math.max(A.x,B.x,C.x))
    const start=Math.max(0,Math.ceil(Math.min(A.y,B.y,C.y))),end=Math.min(N-1,Math.max(A.y,B.y,C.y))
    for(let y=start;y<=end;y++)for(let x=left;x<=right;x++){
      const b=((x-A.x)*y2-(y-A.y)*x2)/det,c=((y-A.y)*x1-(x-A.x)*y1)/det,a=1-b-c
      if(Math.min(a,b,c)<-1e-5)continue
      const i=y*N+x,z=a*A.z+b*B.z+c*C.z
      if(z<=depth[i])continue
      depth[i]=z
      px[i]=a*A.px+b*B.px+c*C.px
      py[i]=a*A.py+b*B.py+c*C.py
      u[i]=a*A.u+b*B.u+c*C.u
      v[i]=a*A.v+b*B.v+c*C.v
    }
  }
  return {depth,px,py,u,v}
}
export function sample({data,width:w,height:h},x,y){
  const a=Math.floor(x),b=Math.floor(y),dx=x-a,dy=y-b
  if(a<0||a+1>=w||b<0||b+1>=h)return null
  const i=(a+b*w)*4,j=i+w*4
  return [0,1,2].map(k=>(1-dy)*((1-dx)*data[i+k]+dx*data[i+k+4])+dy*((1-dx)*data[j+k]+dx*data[j+k+4]))
}
export function readAtlas(uv,image,render=false){
  const x=render?uv.u:uv.px,y=render?uv.v:uv.py
  const atlas=new Array(N*N)
  for(let i=0;i<atlas.length;i++)if(uv.depth[i])atlas[i]=sample(image,x[i],y[i])
  return atlas
}
const zones={
  cheek:[37,-18,13,9],chin:[0,-86,12,4],jaw:[33,-45,7,8],
  lip:[0,-68,12,2.6],under:[32,-5,11,3],bridge:[0,-14,7,12]
}
export function patch(atlas,[cx,cy,rx,ry]){
  const values=[]
  for(let j=Math.max(0,Math.floor((cy+100-ry)/mm));j<Math.min(N,(cy+100+ry)/mm);j++){
    for(let k=-1;k<=1;k+=2){
      if(!cx&&k===1)continue
      for(let x=Math.max(0,Math.floor((k*cx+90-rx)/mm));x<Math.min(N,(k*cx+90+rx)/mm);x++){
        const i=j*N+x,[a,b]=location(i)
        if(atlas[i]&&((a-k*cx)/rx)**2+((b-cy)/ry)**2<1)values.push(atlas[i])
      }
    }
  }
  return values
}
export const middle=(colors,f=.5)=>[0,1,2].map(k=>quantile(colors.map(c=>c[k]),f))
export function measure(atlas){
  return Object.fromEntries(Object.entries(zones).map(([key,zone])=>{
    const samples=patch(atlas,zone)
    if(samples.length<24)throw Error('Front photo needs both cheeks, lips and chin. Check alignment.')
    return [key,middle(samples)]
  }))
}
function ramp(a,b,x){const t=clamp((x-a)/(b-a));return t*t*(3-2*t)}
// Keep eyelashes, brows, occluded nostrils, lip edges and hair off the skin.
// Coordinates here are anatomical millimetres on the common template.
export function confidence(x,y,rgb,base){
  x=Math.abs(x)
  const oval=(cx,cy,w,h)=>Math.hypot((x-cx)/w,(y-cy)/h)
  const rim=ramp(1,.8,oval(0,-9,66,91))
  const eye=ramp(.95,1.26,oval(32,12,24,16))
  const mouth=ramp(.93,1.17,oval(0,-62,31,15))
  const nostril=ramp(.85,1.25,oval(8,-35,12,6))
  const [r,g,b]=rgb
  return ramp(46,25,y)*rim*eye*mouth*nostril*ramp(.43,.77,g/base[1])*ramp(1.9,1.36,r/base[0])*
    ramp(1.95,1.45,(r+20)/(g+20)*(base[1]+20)/(base[0]+20))*ramp(1.34,1.07,(b+10)/(r+10))
}
// Weighted local statistics. Masked taps never pull dark hair into skin.
// Two radii distinguish small patches from changes in ambient illumination.
function box(field,radius){
  const result=new Float32Array(N*N),tmp=new Float32Array(N*N)
  for(const stride of [1,N]){
    const src=stride===1?field:tmp,dst=stride===1?tmp:result
    for(let j=0;j<N;j++){
      let s=0
      const start=stride===1?j*N:j
      for(let i=-radius;i<N;i++){
        if(i+radius<N)s+=src[start+(i+radius)*stride]
        if(i>radius)s-=src[start+(i-radius-1)*stride]
        if(i>=0)dst[start+i*stride]=s
      }
    }
  }
  return result
}
export function transfer(atlas,base){
  const weight=new Float32Array(N*N),logL=new Float32Array(N*N),chroma=new Float32Array(N*N)
  const result=new Uint8Array(N*N*3)
  for(let i=0;i<N*N;i++){
    result[3*i+1]=128
    const c=atlas[i]
    if(!c)continue
    const w=weight[i]=confidence(...location(i),c,base)
    logL[i]=w*Math.log(10+.21*c[0]+.68*c[1]+.11*c[2])
    chroma[i]=w*Math.log((c[0]+24)/(c[1]+24))
  }
  const small=box(logL,4),fine=box(weight,4),wide=box(logL,13),coarse=box(weight,13),red=box(chroma,13)
  const contrast=[],shine=[]
  for(let i=0;i<N*N;i++){
    const w=weight[i]
    if(w<.01||fine[i]<20||coarse[i]<160)continue
    // Erode the uncertain boundary of bangs and sideburns. Hair strands
    // can be close to flesh in luminance and still have strong chroma.
    const safe=ramp(.68,.97,fine[i]/81)*ramp(.52,.87,coarse[i]/729)
    const light=logL[i]/w,local=small[i]/fine[i],ambient=wide[i]/coarse[i]
    const hue=chroma[i]/w-red[i]/coarse[i]
    const residual=.72*(local-light)+.28*(ambient-light)
    const [x,y]=location(i)
    if(Math.abs(Math.abs(x)-35)<13&&Math.abs(y+18)<10){
      contrast.push(Math.abs(residual));shine.push(light-ambient)
    }
    // Pigment only absorbs light. Bright reflections do not become white dots.
    // Only fine positive excursions with a local loss of saturation
    // influence the oil lobe. No large scale source highlights are painted.
    const glint=clamp((light-local-.018)*8)*ramp(.012,-.03,hue)
    result[3*i+2]=Math.round(255*w*safe*glint)
    const dose=Math.max(0,residual-.008)+.43*Math.max(0,hue-.01)
    result[3*i]=Math.round(255*w*safe*clamp(dose*3.55))
    result[3*i+1]=Math.round(128+127*w*safe*clamp(hue*6,-1,1)*ramp(.19,.06,light-ambient))
  }
  return {faceMap:packFaceMap(result),contrast:quantile(contrast,.8),shine:quantile(shine,.97)}
}
