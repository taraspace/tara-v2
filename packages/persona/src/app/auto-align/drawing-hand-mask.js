import {silhouette} from './silhouette.js'

// Flood the non-ink pixels with four-way connectivity. Diagonal strokes
// are continuous barriers, including where two fingertips almost touch.
function fill(mask,w,seed,from,to){
  if(mask[seed]!==from)return
  const pending=[seed]
  mask[seed]=to
  const add=i=>{if(mask[i]===from){mask[i]=to;pending.push(i)}}
  for(let k=0;k<pending.length;k++){
    const i=pending[k]
    if(i%w)add(i-1)
    if(i%w!==w-1)add(i+1)
    add(i-w);add(i+w)
  }
}

// An internal hand outline on the thigh needs its own mask. Use the
// observed forearm and palm centres as separate seeds since a wrist
// crease may divide them. Keep open gaps between the fingers.
export function profileMask(view,trace){
  if(!trace?.arm||!trace.rows.some(r=>r.centers))return
  const {w,h,g,origin,stature}=view.ink,{placement}=view
  const {rows,bottom,step}=trace,size=stature/step
  const column=x=>w/2+(x+origin.x-placement.x)/step
  const margin=Math.ceil(size*.025)
  const left=Math.floor(Math.min(...rows.map(r=>column(r.lo))))-margin
  const right=Math.ceil(Math.max(...rows.map(r=>column(r.hi))))+margin
  const top=bottom-rows.length,width=right-left,height=rows.length+margin
  if(left<0||right>w||top<0||top+height>h)return
  const data=new Uint8Array(width*height)
  const at=(x,j)=>(rows.length-1-j)*width+Math.floor(column(x)-left)
  for(const [j,r] of rows.entries()){
    const a=at(r.lo,j),b=at(r.hi,j)
    for(let i=a;i<=b;i++)if(g[(bottom-1-j)*w+left+i%width]>145)data[i]=1
  }
  for(const level of [.07,.14]){
    const j=Math.round(level*size),r=rows[j]
    if(!r)return
    fill(data,width,at((r.lo+r.hi)/2,j),1,2)
  }
  // Include one pixel of outline, closing the interior stroke where
  // adjoining fingers share a line.
  const pixels=new Uint8Array(data.length)
  for(let i=0;i<data.length;i++)if(data[i]===2)
    pixels[i]=pixels[i-1]=pixels[i+1]=pixels[i-width]=pixels[i+width]=1
  fill(pixels,width,pixels.length-1,0,2)
  for(let i=0;i<pixels.length;i++)pixels[i]=+(pixels[i]!==2)
  const bands=[.22,.107,.089,.043].map(d=>rows.length-Math.round(d*size))
  if(bands[0]<=0)return
  return {pixels,left,top,width,height,bands}
}

export function facingMask(view,trace,sign){
  if(!view?.mask||!trace)return
  const {w,h,rows}=view.mask,{origin,placement,stature}=view
  const step=placement.height/h,size=stature/step,margin=Math.ceil(size*.014)
  const bottom=Math.round(h-(trace.tip+origin.y-placement.y)/step+.5)
  const top=bottom-Math.round(size*.094)
  const column=x=>w/2+(sign*x+origin.x-placement.x)/step
  const bounds=trace.rows.flatMap(r=>[column(r.lo),column(r.hi)])
  const left=Math.floor(Math.min(...bounds))-margin
  const right=Math.ceil(Math.max(...bounds))+margin
  const width=right-left,height=bottom-top+margin
  if(left<0||right>w||top<0||top+height>h)return
  const pixels=new Uint8Array(width*height)
  for(let j=0;j<height;j++)for(const [a,b] of rows[top+j]){
    const lo=Math.max(left,a),hi=Math.min(right,b)
    if(lo<hi)pixels.fill(1,j*width+lo-left,j*width+hi-left)
  }
  return {pixels,left,top,width,height,bands:[]}
}

// Project only triangles of the indicated arm into the source crop.
// The same body, camera, registration and pixel centres as the full
// outline score are used, including perspective and mirrored views.
export function armOverlap(body,view,crop,sign=1){
  if(!crop||!body.parents||!view.pointFor)return
  const root=body.jointNames.indexOf(sign===1?'upperarm_l':'upperarm_r')
  if(root<1)return
  const belongs=body.jointNames.map((_,i)=>{
    while(i>0){
      if(i===root)return true
      i=body.parents[i]
    }
    return false
  })
  const owner=new Uint8Array(body.vertexCount)
  for(let i=0;i<owner.length;i++){
    let weight=0
    for(let k=body.offsets[i];k<body.offsets[i+1];k++)
      if(belongs[body.jointIds[k]])weight+=body.weights[k]
    owner[i]=+(weight>=.5)
  }
  const ids=[],faces=[],index=new Int32Array(owner.length).fill(-1),t=body.triangles
  for(let i=0;i<t.length;i+=3){
    if(owner[t[i]]+owner[t[i+1]]+owner[t[i+2]]<2)continue
    for(let k=i;k<i+3;k++){
      const j=t[k]
      if(index[j]<0){index[j]=ids.length;ids.push(j)}
      faces.push(index[j])
    }
  }
  if(!ids.length)return
  const {width,height,top,left,pixels,bands}=crop
  const mask={ratio:width/height,inside:(x,y)=>
    pixels[Math.floor((.5-y)*height)*width+Math.floor(width/2+x*height)]===1}
  const compare=silhouette(mask,faces,{height,cuts:bands.map(y=>y/height)})
  if(!compare)return
  const {placement,mask:{w,h}}=view,step=placement.height/h
  const frame={x:placement.x+(left+(width-w)/2)*step,y:placement.y+(h-top-height)*step,height:height*step}
  const project=view.pointFor(),xy=new Float32Array(ids.length*2),point={}
  return model=>{
    for(let i=0;i<ids.length;i++){
      const p=project(model.positions,ids[i],point)
      xy[2*i]=p.x;xy[2*i+1]=p.y
    }
    const regions=[]
    const score=compare(xy,frame,regions)
    return {score,regions}
  }
}
