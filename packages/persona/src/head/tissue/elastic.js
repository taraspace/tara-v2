// All positions in millimetres. Resistance is relative, not calibrated in Pa.
// Six times the signed volume, with columns b-a, c-a, d-a.
export function determinant(p,a,b,c,d){
  const x=p[b]-p[a],y=p[b+1]-p[a+1],z=p[b+2]-p[a+2]
  const u=p[c]-p[a],v=p[c+1]-p[a+1],w=p[c+2]-p[a+2]
  const l=p[d]-p[a],m=p[d+1]-p[a+1],n=p[d+2]-p[a+2]
  return x*(v*n-w*m)+y*(w*l-u*n)+z*(u*m-v*l)
}

// Each edge stores point offsets, rest length and stiffness. Each tetrahedron
// stores four point offsets, reciprocal rest determinant and K * V0 / 2.
// Derivatives of the determinant are oriented opposite-face area vectors.
export function potential(p,g,edges,tets){
  let E=0
  g.fill(0)
  for(let j=0;j<edges.length;j+=4){
    const a=edges[j],b=edges[j+1]
    const x=p[b]-p[a],y=p[b+1]-p[a+1],z=p[b+2]-p[a+2]
    const length=Math.sqrt(x*x+y*y+z*z),strain=length-edges[j+2]
    const force=edges[j+3]*strain,f=force/Math.max(length,1e-8)
    E+=.5*force*strain
    g[a]-=f*x;g[a+1]-=f*y;g[a+2]-=f*z
    g[b]+=f*x;g[b+1]+=f*y;g[b+2]+=f*z
  }
  for(let j=0;j<tets.length;j+=6){
    const a=tets[j],b=tets[j+1],c=tets[j+2],d=tets[j+3]
    const x=p[b]-p[a],y=p[b+1]-p[a+1],z=p[b+2]-p[a+2]
    const u=p[c]-p[a],v=p[c+1]-p[a+1],w=p[c+2]-p[a+2]
    const l=p[d]-p[a],m=p[d+1]-p[a+1],n=p[d+2]-p[a+2]
    const bx=v*n-w*m,by=w*l-u*n,bz=u*m-v*l
    const cx=m*z-n*y,cy=n*x-l*z,cz=l*y-m*x
    const dx=y*w-z*v,dy=z*u-x*w,dz=x*v-y*u
    const inv=tets[j+4],J=(bx*x+by*y+bz*z)*inv
    if(!(J>.20))return Infinity
    // Symmetric compression / dilation barrier, quadratic at rest.
    // Limit tensile dilation during opposing, full-strength activation.
    // A smooth quartic penalty leaves ordinary recruitment unaffected.
    const extension=Math.max(0,J-1.45),cubic=extension*extension*extension
    E+=tets[j+5]*((J-1)*(J-1)/J+12*cubic*extension)
    const f=tets[j+5]*(1-1/(J*J)+48*cubic)*inv
    g[a]-=f*(bx+cx+dx);g[a+1]-=f*(by+cy+dy);g[a+2]-=f*(bz+cz+dz)
    g[b]+=f*bx;g[b+1]+=f*by;g[b+2]+=f*bz
    g[c]+=f*cx;g[c+1]+=f*cy;g[c+2]+=f*cz
    g[d]+=f*dx;g[d+1]+=f*dy;g[d+2]+=f*dz
  }
  return E
}

function dot(a,b){
  let value=0
  for(let i=0;i<a.length;i++)value+=a[i]*b[i]
  return value
}
function add(a,b,f){
  for(let i=0;i<a.length;i++)a[i]+=b[i]*f
}

// Jacobi approximation of the rest curvature. Thin skin cells have
// much larger stiffness through their thickness than in the tangent plane.
export function inverseDiagonal(p,edges,tets,sliding){
  const diag=new Float64Array(p.length).fill(.15)
  for(let j=0;j<edges.length;j+=4){
    const a=edges[j],b=edges[j+1],s=edges[j+3]/edges[j+2]**2
    for(let k=0;k<3;k++){
      const h=s*(p[a+k]-p[b+k])**2
      diag[a+k]+=h;diag[b+k]+=h
    }
  }
  for(let j=0;j<tets.length;j+=6){
    const a=tets[j],b=tets[j+1],c=tets[j+2],d=tets[j+3]
    const s=2*tets[j+5]*tets[j+4]**2
    for(let k=0;k<3;k++){
      const m=(k+1)%3,n=(k+2)%3
      const x=p[b+m]-p[a+m],y=p[b+n]-p[a+n]
      const u=p[c+m]-p[a+m],v=p[c+n]-p[a+n]
      const l=p[d+m]-p[a+m],r=p[d+n]-p[a+n]
      const db=u*r-v*l,dc=l*y-r*x,dd=x*v-y*u
      diag[b+k]+=s*db**2;diag[c+k]+=s*dc**2;diag[d+k]+=s*dd**2
      diag[a+k]+=s*(db+dc+dd)**2
    }
  }
  // One scalar per sliding node keeps search directions tangent.
  for(let i=0;i<sliding;i+=3)diag[i]=diag[i+1]=diag[i+2]=(diag[i]+diag[i+1]+diag[i+2])/3
  for(let i=0;i<diag.length;i++)diag[i]=1/diag[i]
  return diag
}

// Quasistatic L-BFGS with Armijo backtracking. Begin from the fitted rest
// configuration on every call so reversing an edit cannot leave hysteresis.
export function equilibrium(rest,diag,energy){
  let p=rest.slice(),g=rest.slice(),next=rest.slice(),grad=rest.slice()
  const dir=rest.slice(),history=[]
  let E=energy(p,g),iterations=0,scale=.5
  const initial=E
  for(;iterations<52&&E>1e-12;iterations++){
    dir.set(g)
    for(let i=history.length-1;i>=0;i--){
      const r=history[i]
      r.alpha=dot(r.step,dir)/r.sy
      add(dir,r.change,-r.alpha)
    }
    for(let i=0;i<dir.length;i++)dir[i]*=scale*diag[i]
    for(const r of history)add(dir,r.step,r.alpha-dot(r.change,dir)/r.sy)
    const decrease=dot(g,dir)
    if(decrease<=1e-8*initial)break
    let trial,step=1
    do{
      for(let i=0;i<p.length;i++)next[i]=p[i]-step*dir[i]
      trial=energy(next,grad)
      if(trial<=E-1e-4*step*decrease)break
      step*=.5
    }while(step>=1e-5)
    if(step<1e-5)break
    const h=history.length===5?history.shift():{step:rest.slice(),change:rest.slice()}
    for(let i=0;i<p.length;i++){
      h.step[i]=next[i]-p[i]
      h.change[i]=grad[i]-g[i]
    }
    h.sy=dot(h.step,h.change)
    if(h.sy>1e-15){
      let curvature=0
      for(let i=0;i<diag.length;i++)curvature+=diag[i]*h.change[i]**2
      scale=h.sy/curvature
      history.push(h)
    }
    const oldP=p,oldG=g
    p=next;g=grad;next=oldP;grad=oldG
    E=trial
  }
  return {p,initial,energy:E,iterations,residual:Math.sqrt(dot(g,g)/g.length)}
}
