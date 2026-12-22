import {stride} from './curves.js'
import {project} from './scissors.js'

// One pixel per projected fiber centerline, independent of strand shading,
// opacity, adaptive sampling and display mode. Never sample the beauty image.
export function silhouetteMask({points,w,h,perspective,depth},near=0,far=Infinity){
  const mask=new Uint8Array(w*h)
  let left=w,right=-1,top=h,bottom=-1
  for(let i=3;i<points.length;i+=3){
    if(i%stride===0)continue
    const x=points[i-3],y=points[i-2],z=points[i-1],end=points[i+2]
    const dx=points[i]-x,dy=points[i+1]-y
    if(!Number.isFinite(dx+dy+z+end)||perspective&&(z<=0||end<=0))continue
    // Clip in screen space before stepping. A knot near the lens can
    // otherwise land thousands of screen widths outside the viewport.
    let a=0,b=1
    if(dx){
      const l=-x/dx,r=(w-x)/dx
      a=Math.max(a,Math.min(l,r));b=Math.min(b,Math.max(l,r))
    }else if(x<0||x>=w)continue
    if(dy){
      const t=-y/dy,u=(h-y)/dy
      a=Math.max(a,Math.min(t,u));b=Math.min(b,Math.max(t,u))
    }else if(y<0||y>=h)continue
    if(a>b)continue
    const steps=Math.max(1,Math.ceil((b-a)*Math.max(Math.abs(dx),Math.abs(dy))))
    for(let k=0;k<=steps;k++){
      const t=a+(b-a)*k/steps
      const col=Math.floor(x+dx*t),row=Math.floor(y+dy*t)
      if(col<0||col>=w||row<0||row>=h||mask[row*w+col])continue
      const distance=perspective?z*end/((1-t)*end+t*z):z+t*(end-z)
      if(distance<near||distance>far||distance>depth(col,row)+.0005)continue
      mask[row*w+col]=255
      left=Math.min(left,col);right=Math.max(right,col)
      top=Math.min(top,row);bottom=Math.max(bottom,row)
    }
  }
  return {mask,bounds:right<0?null:{left,right,top,bottom}}
}

export function captureSilhouette(stage,studio,w,h){
  const visible=studio.root.visible
  // Keep the hair itself (especially Hybrid cards) out of the opaque depth pass.
  try{
    studio.root.visible=false
    return silhouetteMask(project(stage,studio,w,h),stage.camera.near,stage.camera.far)
  }finally{studio.root.visible=visible}
}
