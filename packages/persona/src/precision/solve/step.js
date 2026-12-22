const clamp=(v,l,h)=>Math.min(h,Math.max(l,v))
// Box-constrained damped least squares. Gauss-Seidel in the small normal
// system lets the other sliders compensate when one hits a limit.
export function step(cols,rhs,x,params,penalty){
  const n=x.length,d=new Float64Array(n),g=new Float64Array(n)
  const H=Array.from(x,()=>new Float64Array(n))
  const dot=(a,b)=>{let v=0;for(let i=0;i<a.length;i++)v+=a[i]*b[i];return v}
  for(let i=0;i<n;i++){
    g[i]=dot(cols[i],rhs)-penalty*x[i]
    for(let j=0;j<=i;j++)H[i][j]=H[j][i]=dot(cols[i],cols[j])
    H[i][i]+=penalty+.003
  }
  for(let k=0;k<56;k++)for(let i=0;i<n;i++){
    const {lo,hi}=params[i]
    d[i]=clamp(d[i]+(g[i]-dot(H[i],d))/H[i][i],Math.max(-24,lo-x[i]),Math.min(24,hi-x[i]))
  }
  return d
}
export function folded(t,p,q,vertexCount=24049){
  const normal=(a,i,j,k)=>{
    const x=a[j]-a[i],y=a[j+1]-a[i+1],z=a[j+2]-a[i+2]
    const u=a[k]-a[i],v=a[k+1]-a[i+1],w=a[k+2]-a[i+2]
    return [y*w-z*v,z*u-x*w,x*v-y*u]
  }
  for(let i=0;i<t.length;i+=3){
    const a=3*t[i],b=3*t[i+1],c=3*t[i+2]
    if(a>=vertexCount*3)continue
    const [x,y,z]=normal(p,a,b,c),[u,v,w]=normal(q,a,b,c)
    const area=x*x+y*y+z*z
    if(area>1e-16&&x*u+y*v+z*w<.07*area)return true
  }
  return false
}
