// Front envelope of the fitted face in the cutter's millimetre frame.
// Rasterise only the upper cheeks, bridge and nose. The two surfaces
// diverge below the nose, where the scarf hangs clear of the mouth.
export function veilProfile(body,ref){
  const {restPositions:p,restJoints:j}=ref
  const head=j[body.jointNames.indexOf('head')*3+1]
  const scale=590/(head-j[body.jointNames.indexOf('pelvis')*3+1])
  const width=161,height=104,depth=new Float32Array(width*height)
  const tri=body.triangles
  for(let t=0;t<tri.length;t+=3){
    const i=3*tri[t],k=3*tri[t+1],l=3*tri[t+2]
    const x=80+p[i]*scale,y=25+(p[i+1]-head)*scale,z=p[i+2]*scale
    if(y< -25||y>height+25||z<20)continue
    const ax=(p[k]-p[i])*scale,ay=(p[k+1]-p[i+1])*scale,az=(p[k+2]-p[i+2])*scale
    const bx=(p[l]-p[i])*scale,by=(p[l+1]-p[i+1])*scale,bz=(p[l+2]-p[i+2])*scale
    const det=ax*by-ay*bx
    if(Math.abs(det)<1e-6)continue
    const right=Math.min(width-1,x+Math.max(0,ax,bx)),top=Math.min(height-1,y+Math.max(0,ay,by))
    for(let v=Math.max(0,Math.ceil(y+Math.min(0,ay,by)));v<=top;v++){
      for(let u=Math.max(0,Math.ceil(x+Math.min(0,ax,bx)));u<=right;u++){
        const a=((u-x)*by-(v-y)*bx)/det,b=((v-y)*ax-(u-x)*ay)/det
        if(a<0||b<0||a+b>1)continue
        const h=u+v*width
        depth[h]=Math.max(depth[h],z+a*az+b*bz)
      }
    }
  }
  // A narrow tensioned binding bridges hollows beside the nose.
  return (x,y)=>{
    let best=0
    for(let v=Math.round(y)-2;v<=Math.round(y)+2;v++)
      for(let u=Math.max(-80,Math.round(x)-14);u<=Math.min(80,Math.round(x)+14);u++)
        best=Math.max(best,depth[80+u+(v-1500)*width]-.048*(u-x)**2-.18*(v-y)**2)
    return best
  }
}
