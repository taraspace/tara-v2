import {cameraDefaults} from '../reference-data.js'
import {drawingProjection} from './drawing-camera.js'

function median(values){
  return values.sort((a,b)=>a-b)[values.length>>1]
}

// The outer silhouette alone cannot tell an extra-wide leg from two
// narrower, overlapping ones. Follow a thin internal stroke parallel to
// the outline. Ignore seams, shading and isolated marks near the knee.
export function shinTrace(view){
  if(!view?.side||!view.ink||!view.mask?.rows)return []
  const {placement,ink:{w,h,g,origin,stature}}=view
  const unit=placement.height/h,size=stature/unit
  if(size<400)return []
  const floor=h-(origin.y-placement.y)/unit
  const top=Math.ceil(floor-.410*size),end=Math.floor(floor-.078*size)
  const traces=[[],[]]
  for(let y=top;y<end;y++){
    const runs=view.mask.rows[y]
    if(runs?.length!==1)continue
    const [[lo,hi]]=runs,span=hi-lo
    if(span<size*.024||span>size*.134)continue
    for(const sign of [1,-1]){
      const pixel=i=>g[y*w+(sign===1?lo+i:hi-1-i)]
      const stop=Math.min(size*.028,span*.43)
      for(let i=Math.ceil(size*.004);i<stop;i++){
        if(pixel(i)>145)continue
        const first=i
        let dark=pixel(i)
        while(i+1<stop&&pixel(i+1)<=145)dark=Math.min(dark,pixel(++i))
        if(i-first+1>Math.max(2,size*.004)||Math.min(pixel(first-1),pixel(i+1))-dark<28)continue
        const gap=(first+i+1)/2
        const outer=sign===1?lo:hi
        const x=placement.x-origin.x+(outer-w/2)*unit
        traces[sign===1?0:1].push({row:y,sign,outer:x,near:x+sign*gap*unit,gap})
        break
      }
    }
  }
  const [best,other]=traces.sort((a,b)=>b.length-a.length)
  if(best.length<.70*(end-top)||other.length>.15*(end-top))return []
  const center=median(best.map(r=>r.gap))
  const rows=best.filter(r=>Math.abs(r.gap-center)<Math.max(2,.38*center))
  return rows.length>=.65*(end-top)?rows:[]
}

// Intersect the projected mesh with each observed pixel row. Measure
// homologous edges of both shins even when the far leg is fully hidden.
// Pitch and perspective alter their relative heights and apparent widths.
function separation(view,model,body,rows,yaw){
  const {placement:p,ink:{h}}=view
  const camera={...cameraDefaults,pivot:view.stature/2,...view.camera,yaw}
  const project=drawingProjection('Side',camera,view.offset)
  const {positions}=model,{triangles,anchor=positions}=body
  const step=p.height/h,sign=rows[0].sign
  const n=positions.length/3,x=new Float32Array(n),y=new Float32Array(n),pt={}
  for(let i=0;i<n;i++){
    project(positions,i,pt)
    x[i]=sign*pt.x/step
    y[i]=h-(pt.y-p.y)/step-.5
  }
  const near=new Float32Array(h).fill(Infinity),far=near.slice()
  const top=rows[0].row,end=rows.at(-1).row
  for(let i=0;i<triangles.length;i++){
    let a=triangles[i],b=triangles[i%3===2?i-2:i+1]
    if(y[a]>y[b])[a,b]=[b,a]
    if(y[b]===y[a]||y[b]<=top||y[a]>end)continue
    const edge=anchor[3*a]>0?near:far
    const slope=(x[b]-x[a])/(y[b]-y[a])
    for(let j=Math.max(top,Math.ceil(y[a]));j<=end&&j<y[b];j++)
      edge[j]=Math.min(edge[j],x[a]+(j-y[a])*slope)
  }
  return rows.map(({row})=>near[row]-far[row])
}

// Estimate an absolute yaw in degrees from the near/far gap only. The
// caller must validate the proposed lens on the complete figure.
export function estimateShinYaw(view,model,body){
  const rows=shinTrace(view)
  if(!rows.length||!body?.triangles?.length||!model?.positions)return
  const angle=-rows[0].sign*8
  const a=separation(view,model,body,rows,0),b=separation(view,model,body,rows,angle)
  const estimates=[]
  for(let i=0;i<rows.length;i++){
    const gain=b[i]-a[i]
    if(!Number.isFinite(gain)||gain<2)continue
    estimates.push(angle*(rows[i].gap-a[i])/gain)
  }
  if(estimates.length<rows.length*.8)return
  const yaw=median(estimates)
  if(Math.abs(yaw)>10||Math.abs(yaw)<1||median(estimates.map(v=>Math.abs(v-yaw)))>1.6)return
  return +yaw.toFixed(2)
}

// Keep rows fixed while a pose solver probes the rig. Positive residuals
// mean too much of the far leg is visible at that height, in millimetres.
export function shinResiduals(view,model,body,rows=shinTrace(view)){
  if(!rows.length)return []
  const gap=separation(view,model,body,rows,view.camera?.yaw??0)
  const mm=1000*view.placement.height/view.ink.h
  return gap.map((v,i)=>Number.isFinite(v)?mm*(v-rows[i].gap):NaN)
}
