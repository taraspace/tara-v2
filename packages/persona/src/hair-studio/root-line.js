import {N,stride} from './curves.js'
import {hairLayer} from './lock-picker.js'
import {rootDefaults} from './root-pigment.js'
import {scalpOrigin} from './scalp-field.js'

// Match the cumulative rest distance in detailGeometry. Trimming has already
// redistributed the knots. The shader interpolates distance along each chord.
function arcAt(out,first,end,t){
  let length=0
  for(let i=first+3;i<=end;i+=3){
    const x=out[i]-out[i-3],y=out[i+1]-out[i-2],z=out[i+2]-out[i-1]
    length+=(i===end?t:1)*Math.sqrt(x*x+y*y+z*z)
  }
  return length*1000
}

// Invert hairGrowth at the center of its smoothstep, including the stable
// guide and follower multipliers. Convert back to a signed brush offset.
function offsetAt(arc,guide,shade,halfBlend,base){
  const seed=Math.max(0,Math.min(1,(shade-.72)/.56))
  const factor=.77+.32*((guide*.618034)%1)+.15*seed
  return Math.max(0,Math.min(120,(arc-halfBlend)/factor))-base
}

// Some follicles turn into the scalp briefly before looping out again.
function inward(out,i){
  let dot=0
  for(let k=0;k<3;k++)dot+=(out[i+k-3]-scalpOrigin[k])*(out[i+k]-out[i+k-3])
  return dot<0
}

// Freehand strokes usually advance by just a few pixels. Skip whole fibers
// outside each step instead of revisiting every knot on every pointer event.
function fiberBounds(p){
  const bounds=new Float32Array(p.length/stride*4)
  for(let i=0,k=0;i<p.length;i+=stride,k+=4){
    let left=p[i],right=left,top=p[i+1],bottom=top
    for(let j=i+3;j<i+stride;j+=3){
      left=Math.min(left,p[j]);right=Math.max(right,p[j])
      top=Math.min(top,p[j+1]);bottom=Math.max(bottom,p[j+1])
    }
    bounds[k]=left;bounds[k+1]=right;bounds[k+2]=top;bounds[k+3]=bottom
  }
  return bounds
}

export function rootLine(projection,start,ui,groom){
  const {points:p,depth,perspective,w,h,zones,fibers:{out,ids,shade}}=projection
  const front=projection.front??hairLayer(projection,true)
  const {zone,guideFilter,brushDepth=12}=ui,reach=brushDepth*.001
  const halfBlend=(groom.rootFeather??rootDefaults.rootFeather)*.5,base=groom.rootLength??0
  const path=[start],groups=new Map(),hits=new Map(),bounds=fiberBounds(p)
  function sweep(end){
    const from=path.at(-1),dx=end.x-from.x,dy=end.y-from.y
    if(!Number.isFinite(reach)||reach<0||Math.hypot(dx,dy)<(path.length===1?3:1))return hits
    path.push(end)
    const left=Math.min(from.x,end.x),right=Math.max(from.x,end.x)
    const top=Math.min(from.y,end.y),bottom=Math.max(from.y,end.y)
    const changed=new Set()
    let covered=false
    for(let fiber=0;fiber<ids.length;fiber++){
      const b=4*fiber
      if(bounds[b]>right||bounds[b+1]<left||bounds[b+2]>bottom||bounds[b+3]<top)continue
      const id=ids[fiber],first=fiber*stride
      if((zone&&zone!==zones[id])||(guideFilter&&!guideFilter.has(id)))continue
      for(let i=first+3;i<first+stride;i+=3){
        const ax=p[i-3],ay=p[i-2],bx=p[i],by=p[i+1]
        if(ax<left&&bx<left||ax>right&&bx>right||ay<top&&by<top||ay>bottom&&by>bottom)continue
        const sx=bx-ax,sy=by-ay,x=ax-from.x,y=ay-from.y,det=dx*sy-dy*sx
        if(Math.abs(det)<1e-8)continue
        const u=(x*sy-y*sx)/det,v=(x*dy-y*dx)/det
        if(u<0||u>1||v<0||v>1)continue
        const px=from.x+u*dx,py=from.y+u*dy,z0=p[i-1],z1=p[i+2]
        if(px<0||px>=w||py<0||py>=h||perspective&&(z0<=0||z1<=0))continue
        const t=perspective?v*z0/((1-v)*z1+v*z0):v,z=z0+(z1-z0)*t
        if(z>depth(px,py)+.0005)continue
        // Include unselected occluders, even for a zero-width or horizontal
        // stroke. Skip rasterization entirely when a step crosses no hair.
        if(!covered){front.cover(left-1,top-1,right+1,bottom+1);covered=true}
        if(z>front(px,py,i)+reach)continue
        // A returning curl can cross the line twice. Count only the nearer
        // branch, including when the rear branch falls inside Brush depth.
        let group=groups.get(id)
        if(group?.get(fiber)?.depth<=z)continue
        const arc=arcAt(out,first,i,t)
        if(arc<.5||arc<halfBlend&&inward(out,i))continue
        if(!group)groups.set(id,group=new Map())
        group.set(fiber,{fiber,depth:z,x:px,y:py,screenFraction:v,segment:i/3%N-1,
          offset:offsetAt(arc,id,shade?.[fiber]??1,halfBlend,base)})
        changed.add(id)
      }
    }
    // One stored offset drives a whole guide. A median keeps a stray wisp
    // from shifting a dense lock's transition away from the drawn line.
    for(const id of changed){
      const samples=[...groups.get(id).values()].sort((a,b)=>a.offset-b.offset)
      const a=samples[(samples.length-1)>>1],b=samples[samples.length>>1]
      hits.set(id,{...a,offset:(a.offset+b.offset)*.5})
    }
    return hits
  }
  sweep.path=path
  return sweep
}
