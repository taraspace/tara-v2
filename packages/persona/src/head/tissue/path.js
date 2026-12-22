// A tension-only cable in the plane through its endpoints and the antero-
// posterior axis. The upper convex hull gives the taut polyline over the
// orbital rim. Differentiate contact height as well as planar interpolation
// so tension follows the wrapping surface as the insertion moves.
const steps=24
export function cable(front){
  const height=new Float64Array(steps+1),hull=new Uint8Array(steps+1)
  const nx=height.slice(),ny=height.slice(),slope=new Float64Array(2)
  const derivative=new Float64Array(6)
  return function measure(p,a,b,route,g,target,stiffness){
    const x=p[a],y=p[a+1],dx=p[b]-x,dy=p[b+1]-y
    const r=Math.sqrt(dx*dx+dy*dy)/steps
    let last=0
    height[0]=p[a+2]
    for(let j=1;j<=steps;j++){
      if(j===steps)height[j]=p[b+2]
      else{
        const z=front(x+dx*j/steps,y+dy*j/steps,slope)
        height[j]=z??-Infinity
        nx[j]=slope[0];ny[j]=slope[1]
      }
      while(last){
        const u=hull[last-1],v=hull[last]
        if((height[v]-height[u])*(j-v)>(height[j]-height[v])*(v-u))break
        last--
      }
      hull[++last]=j
    }
    let length=0,planar=0,previous=0
    derivative.fill(0)
    if(route)route.push(x,y,height[0])
    for(let j=1;j<=last;j++){
      const u=hull[j-1],v=hull[j],d=v-u,dz=height[v]-height[u]
      const len=Math.sqrt((d*r)**2+dz*dz)
      length+=len
      if(route)route.push(x+dx*v/steps,y+dy*v/steps,height[v])
      if(!g)continue
      const vertical=dz/Math.max(1e-8,len)
      planar+=(d/steps)**2/Math.max(1e-8,len)
      if(!u)derivative[2]=-vertical
      else{
        const diff=previous-vertical,w=u/steps
        derivative[0]+=(1-w)*nx[u]*diff;derivative[1]+=(1-w)*ny[u]*diff
        derivative[3]+=w*nx[u]*diff;derivative[4]+=w*ny[u]*diff
      }
      previous=vertical
    }
    if(!g)return length
    if(length<=target)return 0
    const force=stiffness*(length-target)
    g[a]+=force*(derivative[0]-dx*planar)
    g[a+1]+=force*(derivative[1]-dy*planar)
    g[a+2]+=force*derivative[2]
    g[b]+=force*(derivative[3]+dx*planar)
    g[b+1]+=force*(derivative[4]+dy*planar)
    g[b+2]+=force*previous
    return .5*force*(length-target)
  }
}
