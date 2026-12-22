import {silhouette} from './silhouette.js'
import {drawingProjection} from './drawing-camera.js'

// A light neutral turnaround sheet has much sharper outlines than the
// segmentation of a human pose detector. Flood from the paper border so
// white highlights inside an inked outline remain part of the figure.
export function drawingMask(rgba,w,h,keepInk=true){
  const n=w*h,mask=new Uint8Array(n),queue=new Int32Array(n)
  // Keep interior ink for the occluded profile arm and the front toes.
  const green=keepInk?new Uint8Array(n):null
  let background=0
  for(let x=0;x<w;x++)background+=rgba[x*4+1]/w
  for(let i=0;i<n;i++){
    const r=rgba[4*i],g=rgba[4*i+1],b=rgba[4*i+2]
    if(green)green[i]=rgba[4*i+3]>100?g:255
    if(rgba[4*i+3]>100&&(Math.max(r,g,b)-Math.min(r,g,b)>15||g<background-48))mask[i]=1
  }
  function fill(start,from,to){
    let count=0
    function visit(i){
      if(mask[i]===from){mask[i]=to;queue[count++]=i}
    }
    visit(start)
    for(let j=0;j<count;j++){
      const i=queue[j]
      if(i%w)visit(i-1)
      if(i%w<w-1)visit(i+1)
      visit(i-w);visit(i+w)
    }
    return count
  }
  for(let i=0;i<n;i++)if(i<w||i>=n-w||i%w===0||i%w===w-1)fill(i,0,2)
  for(let i=0;i<n;i++)mask[i]=+(mask[i]!==2)
  let size=0,start
  for(let i=0;i<n;i++)if(mask[i]===1){
    const count=fill(i,1,2)
    if(count>size){size=count;start=i}
  }
  if(!size||size<.01*n||size>.78*n)throw Error('Use a single full figure on plain light paper.')
  fill(start,2,1)
  const rows=Array.from({length:h},()=>[])
  let top=h,bottom=0
  for(let y=0;y<h;y++){
    for(let x=0;x<w;x++){
      if(mask[y*w+x]!==1)continue
      const left=x
      while(x+1<w&&mask[y*w+x+1]===1)x++
      rows[y].push([left,x+1])
      top=Math.min(top,y);bottom=y+1
      if(!left||x===w-1)throw Error('Leave space around the whole figure.')
    }
  }
  if(!top||bottom===h||bottom-top<h*.45)throw Error('Include the crown and soles with a small margin.')
  return {w,h,rows,top,bottom,green,ratio:w/h,inside(x,y){
    const i=Math.floor(w/2+x*h),j=Math.floor((.5-y)*h)
    return i>=0&&i<w&&j>=0&&j<h?mask[j*w+i]===1:null
  }}
}

export async function readDrawing(pair){
  const image=pair.layer.querySelector('img')
  if(!image.src)throw Error(pair.angle+' is still loading.')
  await image.decode()
  const canvas=document.createElement('canvas')
  const scale=Math.min(1,1280/Math.max(image.naturalWidth,image.naturalHeight))
  const w=canvas.width=Math.round(image.naturalWidth*scale)
  const h=canvas.height=Math.round(image.naturalHeight*scale)
  const g=canvas.getContext('2d')
  g.fillStyle='white';g.fillRect(0,0,w,h)
  if(pair.item().flip)g.setTransform(-1,0,0,1,w,0)
  g.drawImage(image,0,0,w,h)
  return drawingMask(g.getImageData(0,0,w,h).data,w,h,pair.angle!=='Back')
}

// Only straight drawings can provide unprojected width and depth cuts.
// An estimated lens describes the projection of such a drawing. Manual
// camera changes remove that provenance and require projected measurements.
export function axialDrawing({camera:c}){
  return !c||c.animeFit===true||c.ortho&&!c.pitch&&!c.yaw&&!c.roll&&c.size===100&&!c.x&&!c.y
}

export function drawingView(body,pair,mask,stature,offset,inspect=false,visible){
  const {angle,key}=pair,{w,h,rows,top,bottom}=mask
  const side=angle==='Side',item=pair.item()
  const c=item.camera
  if(!inspect&&!axialDrawing(item))
    throw Error('Use the default orthographic camera for Anime fitting.')
  const width=bottom-top,scale=stature/width
  const row=t=>rows[Math.floor(bottom-width*t)]
  const centers=[]
  for(let i=0;i<24;i++){
    const runs=row(.48+i*.007)
    const central=runs[Math.floor(runs.length/2)]
    if(runs.length%2)centers.push((central[0]+central[1])/2)
  }
  if(!centers.length)throw Error('Cannot locate the torso in '+angle+'.')
  const center=centers.sort((a,b)=>a-b)[centers.length>>1]
  // Body cuts stay in the orthographic frame. Only the projection used
  // for silhouette scoring and overlay points changes with the camera.
  let project=drawingProjection(angle,null,offset)
  const origin=project([0,0,0],0)
  // Respect an already registered drawing. Otherwise remove paper margins
  // once, before measuring either the original or any fitted candidate.
  const unit=item.height/h
  const aligned=Math.abs(item.y+(h-bottom)*unit-origin.y)<.03&&
    Math.abs(item.y+(h-top)*unit-origin.y-stature)<.03
  const placement=inspect||aligned?{x:item.x,y:item.y,height:item.height}:
    {height:h*scale,x:origin.x+(w/2-center)*scale,y:origin.y+(bottom-h)*scale}
  function setCamera(camera){
    project=drawingProjection(angle,camera,offset)
    if(camera)placement.camera=camera
    else delete placement.camera
  }
  if(c)setCamera(c)
  function projected(m){
    const a=new Float32Array(2*m.positions.length/3)
    for(let i=0;i<a.length/2;i++){
      const p=project(m.positions,i)
      a[2*i]=p.x;a[2*i+1]=p.y
    }
    return a
  }
  // Measure regional drift on the same raster and registration as the
  // full score. Keep cuts relative to the figure, independent of margins.
  const cuts=[.145,.207,.45,.573,.925].map(t=>(top+width*t)/h)
  const overlap=silhouette(mask,visible?.triangles??body.triangles,{height:Math.min(h,1024),cuts})
  if(!overlap)throw Error('The drawing is too small to fit.')
  let pose
  const poseFor=m=>pose?pose(m):m
  const show=m=>visible?visible(m):m
  function scoreShared(m,detail=false){
    const regions=detail===true?[]:null
    const score=overlap(projected(show(m)),placement,regions)
    return regions?{score,regions}:score
  }
  return {angle,key,side,stature,pixel:h,mask,center,origin,offset,placement,setCamera,inspect,
    usePose(fn){pose=fn},poseFor,scoreShared,
    marks:[],spans:[],rejected:[],sample(){},
    get camera(){return placement.camera},
    get lens(){return placement.camera},
    ink:side&&mask.green?{g:mask.green,w,h,origin,stature}:undefined,
    cuts(t){
      const y=Math.floor(h*(1-(origin.y+t*stature-placement.y)/placement.height))
      return (rows[y]??[]).map(run=>run.map(x=>placement.x-origin.x+(x-w/2)*placement.height/h))
    },
    score:m=>scoreShared(poseFor(m)),
    pointFor:()=>project,frameFor(m){
      const model=poseFor(m)
      return {model,placement,xy:projected(show(model)),triangles:visible?.triangles,point:project,inside:mask.inside}
    }}

}

// Opposite orthographic views should have the same silhouette wherever
// the pose agrees. Work in source pixels, folding each pair of edges about
// the median torso centre. The back view often stops at the heels, so
// exclude the feet when measuring the vertical scale and translation.
function profile(view){
  const {mask:{w,h,rows,top,bottom},center,origin}=view
  const {placement:p}=view,unit=p.height/h,length=bottom-top
  const x=origin.x+(w/2-center)*unit,crown=p.y+(h-top)*unit-origin.y
  if(Math.abs(x-p.x)>.005*length*unit)return
  let symmetric=0,split=0
  const radii=[],spans=[]
  for(let i=top;i<bottom;i++){
    const edges=rows[i].flat(),n=edges.length/2,row=[]
    let error=0
    for(let j=0;j<n;j++){
      const a=edges[j],b=edges[2*n-1-j]
      row.push((b-a)/2)
      error=Math.max(error,Math.abs((a+b)/2-center))
    }
    if(n&&error<=Math.max(1,length*.002))symmetric++
    if(n>1)split++
    if(n)spans.push(row[0])
    radii.push(row)
  }
  // Reject different stances, sparse contours and nearly featureless
  // sheets. They cannot distinguish a change of pose from camera drift.
  if(symmetric<length*.90||split<length*.18)return
  spans.sort((a,b)=>a-b)
  if(spans[Math.floor(spans.length*.9)]-spans[Math.floor(spans.length*.1)]<.02*length)return
  return {unit,crown,x,length,radii}
}

export function registerDrawings(views){
  const front=views.find(v=>v.angle==='Front'),back=views.find(v=>v.angle==='Back')
  if(!front?.mask||!back?.mask||front.inspect||back.inspect||front.camera||back.camera)return false
  const a=profile(front),b=profile(back)
  if(!a||!b)return false
  const start=Math.round(.03*a.length),end=Math.round(.90*a.length)
  const ratio=a.unit/b.unit,offset=(b.crown-a.crown)/b.unit
  const range=.016*a.length*ratio,cap=.01*a.length
  // Project a front row i to back row offset + i * ratio. Saturate
  // mismatches so that individual thumbs or crossing limbs cannot decide
  // the placement for the rest of the figure.
  function loss(shift,scale){
    if(Math.abs(shift-offset)>range||Math.abs(shift-offset+(scale-ratio)*a.length)>range||
      Math.abs(scale-ratio)>.02*ratio)return Infinity
    let total=0
    for(let i=start;i<end;i++){
      const u=a.radii[i],v=b.radii[Math.floor(shift+(i+.5)*scale)]
      if(!u.length||u.length!==v?.length){total+=cap;continue}
      for(let j=0;j<u.length;j++)total+=Math.min(cap,Math.abs(u[j]-v[j]/scale))/u.length
    }
    return total/(end-start)
  }
  const initial=loss(offset,ratio)
  let best={cost:initial,shift:offset,scale:ratio}
  for(let step=range/8;step>.025;step/=4){
    const {shift,scale}=best
    for(let i=-8;i<=8;i++)for(let j=-8;j<=8;j++){
      const y=shift+step*i,r=scale+step*(j-i)/a.length
      const cost=loss(y,r)
      if(cost<best.cost)best={cost,shift:y,scale:r}
    }
  }
  if(best.cost>Math.min(.3*cap,Math.max(.75,a.length*.0018)))return false
  // Prefer the common page scale if the residual gain from subpixel
  // resampling is negligible. This also keeps repeated fits stationary.
  const same=back.mask.h/front.mask.h
  const pageLoss=loss(0,same)
  if(pageLoss<=best.cost+.04)best={cost:pageLoss,shift:0,scale:same}
  const adjusted=initial-best.cost>.04
  if(adjusted){
    const {mask:{h,top,w},center,origin}=back
    const unit=a.unit/best.scale
    back.placement.height=h*unit
    back.placement.y=a.crown+origin.y-(h-top-best.shift)*unit
    b.x=origin.x+(w/2-center)*unit
  }
  const changed=adjusted||front.placement.x!==a.x||back.placement.x!==b.x
  front.placement.x=a.x
  back.placement.x=b.x
  return changed
}
