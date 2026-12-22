// Vertex / triangle contact within an open rectangular cloth net. A
// vertex may land between samples even when all pairs of particles are
// separated. Project along the normal on its original side of the face.
export function foldContact(rest,sources,stride){
  const n=sources.length,first=new Int32Array(8192),next=new Int32Array(n)
  const {floor,sqrt,min,max}=Math
  const hash=(i,j,k)=>((i*73856093)^(j*19349663)^(k*83492791))&(first.length-1)
  let pitch=0
  for(let m=stride;m<n;m++){
    const i=sources[m],j=sources[m-stride]
    pitch+=Math.hypot(rest[i]-rest[j],rest[i+1]-rest[j+1],rest[i+2]-rest[j+2])
  }
  pitch/=(n-stride)*1000
  const fixed=stride*3
  let p,prev,gap,inv
  function face(a,b,c){
    const ax=p[a],ay=p[a+1],az=p[a+2]
    const bx=p[b]-ax,by=p[b+1]-ay,bz=p[b+2]-az
    const cx=p[c]-ax,cy=p[c+1]-ay,cz=p[c+2]-az
    let nx=by*cz-bz*cy,ny=bz*cx-bx*cz,nz=bx*cy-by*cx
    const len=sqrt(nx*nx+ny*ny+nz*nz)
    if(len<1e-10)return
    nx/=len;ny/=len;nz/=len
    const bb=bx*bx+by*by+bz*bz,cc=cx*cx+cy*cy+cz*cz,bc=bx*cx+by*cy+bz*cz
    const d=1/(len*len),reach=gap*1.5
    const u0=floor((ax+min(0,bx,cx)-reach)*inv),u1=floor((ax+max(0,bx,cx)+reach)*inv)
    const v0=floor((ay+min(0,by,cy)-reach)*inv),v1=floor((ay+max(0,by,cy)+reach)*inv)
    const w0=floor((az+min(0,bz,cz)-reach)*inv),w1=floor((az+max(0,bz,cz)+reach)*inv)
    for(let h=w0;h<=w1;h++)for(let k=v0;k<=v1;k++)for(let l=u0;l<=u1;l++){
      for(let t=first[hash(l,k,h)];t>=0;t=next[t]){
        const i=t*3
        if(i===a||i===b||i===c)continue
        const x=p[i]-ax,y=p[i+1]-ay,z=p[i+2]-az
        const dot=x*nx+y*ny+z*nz
        if(dot>=reach||dot<=-reach)continue
        const ab=x*bx+y*by+z*bz,ac=x*cx+y*cy+z*cz
        const v=d*(ab*cc-ac*bc),w=d*(ac*bb-ab*bc),u=1-v-w
        if(v<-.06||w<-.06||u<-.06)continue
        const dx=prev[i]-u*prev[a]-v*prev[b]-w*prev[c]
        const dy=prev[i+1]-u*prev[a+1]-v*prev[b+1]-w*prev[c+1]
        const dz=prev[i+2]-u*prev[a+2]-v*prev[b+2]-w*prev[c+2]
        const side=dx*nx+dy*ny+dz*nz<0?-1:1
        if(dot*side>=gap)continue
        const A=a<fixed?0:u,B=b<fixed?0:v,C=c<fixed?0:w
        const amount=(side*gap-dot)*.86/(1+A*A+B*B+C*C)
        const X=nx*amount,Y=ny*amount,Z=nz*amount
        p[i]+=X;p[i+1]+=Y;p[i+2]+=Z
        p[a]-=A*X;p[a+1]-=A*Y;p[a+2]-=A*Z
        p[b]-=B*X;p[b+1]-=B*Y;p[b+2]-=B*Z
        p[c]-=C*X;p[c+1]-=C*Y;p[c+2]-=C*Z
      }
    }
  }
  // A crossing can start between two edges without any vertex entering a
  // face. Test the closest points of interior segments on nearby strips.
  const ends=[],heads=new Int32Array(16384)
  for(let k=0;k<n;k++){
    if(k%stride)ends.push(3*k,3*k-3)
    if(k>=stride)ends.push(3*k,3*(k-stride))
    if(k>=stride&&k%stride)ends.push(3*k,3*(k-stride-1))
  }
  const edges=Int32Array.from(ends),siblings=new Int32Array(ends.length)
  function edgePairs(){
    const extent=inv*.625
    heads.fill(-1)
    for(let e=0;e<edges.length;e+=2){
      const a=edges[e],b=edges[e+1]
      const ax=p[a],ay=p[a+1],az=p[a+2],x=p[b]-ax,y=p[b+1]-ay,z=p[b+2]-az
      const x0=ax+.5*x,y0=ay+.5*y,z0=az+.5*z,uu=x*x+y*y+z*z
      const h=floor(x0*extent),k=floor(y0*extent),l=floor(z0*extent)
      const d0=gap*1.3
      const loX=min(ax,p[b])-d0,hiX=max(ax,p[b])+d0
      const loY=min(ay,p[b+1])-d0,hiY=max(ay,p[b+1])+d0
      const loZ=min(az,p[b+2])-d0,hiZ=max(az,p[b+2])+d0
      for(let v=l-1;v<=l+1;v++)for(let r=k-1;r<=k+1;r++)for(let u=h-1;u<=h+1;u++){
        for(let f=heads[hash(u,r,v)];f>=0;f=siblings[f]){
          const c=edges[f],d=edges[f+1]
          if(a===c||b===c||a===d||b===d||
             p[c]<loX&&p[d]<loX||p[c]>hiX&&p[d]>hiX||
             p[c+1]<loY&&p[d+1]<loY||p[c+1]>hiY&&p[d+1]>hiY||
             p[c+2]<loZ&&p[d+2]<loZ||p[c+2]>hiZ&&p[d+2]>hiZ)continue
          const dx=p[d]-p[c],dy=p[d+1]-p[c+1],dz=p[d+2]-p[c+2]
          const vv=dx*dx+dy*dy+dz*dz,uv=dx*x+dy*y+dz*z
          const wx=ax-p[c],wy=ay-p[c+1],wz=az-p[c+2]
          const uw=x*wx+y*wy+z*wz,vw=dx*wx+dy*wy+dz*wz
          const det=uu*vv-uv*uv
          if(det<1e-13)continue
          const s=(uv*vw-vv*uw)/det,t=(uu*vw-uv*uw)/det
          if(s<.0||s>1||t<.0||t>1)continue
          const X=wx+x*s-dx*t,Y=wy+y*s-dy*t,Z=wz+z*s-dz*t
          const d2=X*X+Y*Y+Z*Z
          if(d2>d0*d0||d2<1e-14)continue
          const nx=prev[a]*(1-s)+prev[b]*s-prev[c]*(1-t)-prev[d]*t
          const ny=prev[a+1]*(1-s)+prev[b+1]*s-prev[c+1]*(1-t)-prev[d+1]*t
          const nz=prev[a+2]*(1-s)+prev[b+2]*s-prev[c+2]*(1-t)-prev[d+2]*t
          const sign=nx*X+ny*Y+nz*Z<0?-1:1
          if(sign===1&&d2>=gap*gap)continue
          const A=a<fixed?0:1-s,B=b<fixed?0:s,C=c<fixed?0:1-t,D=d<fixed?0:t
          const m=(sign*gap/sqrt(d2)-1)*.92/(A*A+B*B+C*C+D*D+1e-8)
          p[a]+=m*A*X;p[a+1]+=m*A*Y;p[a+2]+=m*A*Z
          p[b]+=m*B*X;p[b+1]+=m*B*Y;p[b+2]+=m*B*Z
          p[c]-=m*C*X;p[c+1]-=m*C*Y;p[c+2]-=m*C*Z
          p[d]-=m*D*X;p[d+1]-=m*D*Y;p[d+2]-=m*D*Z
        }
      }
      const bucket=hash(h,k,l)
      siblings[e]=heads[bucket]
      heads[bucket]=e
    }
  }
  return function project(current,last,scale,thickness,extra=false){
    p=current;prev=last
    gap=min(.012,.43*pitch*scale)+thickness*.001
    inv=1/(1.7*pitch*scale)
    if(extra)edgePairs()
    first.fill(-1)
    for(let t=stride;t<n;t++){
      const i=t*3
      const m=hash(floor(p[i]*inv),floor(p[i+1]*inv),floor(p[i+2]*inv))
      next[t]=first[m];first[m]=t
    }
    for(let j=0;j<n-stride;j+=stride)for(let t=j;t<j+stride-1;t++){
      const a=3*t,b=a+fixed
      face(a,b,b+3);face(a,b+3,a+3)
    }
  }
}
