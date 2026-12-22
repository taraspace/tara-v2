// Render the exact registration projection locally. No GLB material or
// executable content is loaded.
export function overview(g){
  const p=g.attributes.position.array,t=g.index.array
  const depth=new Float32Array(900*900).fill(-Infinity)
  const rgba=new Uint8ClampedArray(depth.length*4)
  for(let i=0;i<t.length;i+=3){
    const a=t[i]*3,b=t[i+1]*3,c=t[i+2]*3
    const x=449.5+.9*p[a],y=449.5-.9*p[a+1]
    const u=.9*(p[b]-p[a]),v=-.9*(p[b+1]-p[a+1]),w=.9*(p[c]-p[a]),h=-.9*(p[c+1]-p[a+1])
    const det=u*h-v*w
    if(Math.abs(det)<1e-8)continue
    const endX=Math.min(899,x+Math.max(0,u,w)),endY=Math.min(899,y+Math.max(0,v,h))
    const startX=Math.max(0,Math.ceil(x+Math.min(0,u,w))),startY=Math.max(0,Math.ceil(y+Math.min(0,v,h)))
    for(let j=startY;j<=endY;j++)for(let k=startX;k<=endX;k++){
      const s=((k-x)*h-(j-y)*w)/det,r=((j-y)*u-(k-x)*v)/det
      if(s>=0&&r>=0&&s+r<=1){
        const id=900*j+k,z=p[a+2]*(1-r-s)+p[b+2]*s+p[c+2]*r
        if(z>depth[id])depth[id]=z
      }
    }
  }
  for(let i=0;i<depth.length;i++){
    if(!Number.isFinite(depth[i]))continue
    const x=depth[i+1]-depth[i-1],y=depth[i+900]-depth[i-900]
    const lum=80+140*((2+.4*x+.5*y)/Math.hypot(2,x,y)||0)
    rgba.set([lum,lum,lum,255],4*i)
  }
  return rgba
}
