import {scalpOrigin} from './scalp-field.js'
import {N} from './curves.js'
export const dt=1/120
const {sqrt,max,min,sin,abs}=Math
const noInertia=[0,0,0]

// Distance constraints use XPBD compliance. The weaker, longer constraints
// resist bending while a local rest target preserves the artist's silhouette.
export function simulate(styled,settings,colliders=[],scalp,contact){
  const {out:rest,holds}=styled
  const p=rest.slice(),prev=p.slice(),delta=new Float32Array(p.length/3*4)
  const inv=new Float32Array(p.length/3)
  // Pinning is fixed for the life of the solver. Interleave four independent
  // guides so consecutive constraints don't depend on the preceding write.
  // Within each guide the solve still progresses from root to tip.
  const active=new Uint32Array(inv.length)
  let count=0
  for(let start=0;start<holds.length;start+=4){
    const end=min(start+4,holds.length)
    for(let j=2;j<N;j++)for(let guide=start;guide<end;guide++){
      const i=guide*N+j
      inv[i]=min(1,max(0,(j/(N-1)-holds[guide])*6))
      if(inv[i])active[count++]=i
    }
  }
  const distances=[1,2,4].map(span=>{
    const len=new Float32Array(count),lambda=new Float32Array(count)
    for(let n=0;n<count;n++){
      const i=active[n]
      if(i%N<span)continue
      const a=3*i,b=3*(i-span)
      len[n]=Math.hypot(rest[a]-rest[b],rest[a+1]-rest[b+1],rest[a+2]-rest[b+2])
    }
    return {span,len,lambda}
  })
  function step(time,shake=0,inertia=noInertia,angular){
    const stiffness=settings.stiffness*.01,wind=settings.wind*.01,drag=1-settings.damping*(angular ? .0035 : .006)
    for(let n=0;n<count;n++){
      const i=active[n],w=inv[i]
      const k=i*3,t=i%N/(N-1)
      const stiffnessForce=angular
        ? .0016+stiffness**2*.017+.006*(1-t)
        :.002+stiffness**2*.056+.002*(1-t)
      let x=shake*(.6+2*t),y=angular?0:-5,z=0
      if(wind){
        x+=wind*(13+5*sin(time*4+p[k+1]*9))
        z=wind*4*sin(time*6+i*.002)
      }
      if(angular){
        const rx=p[k]-scalpOrigin[0],ry=p[k+1]-scalpOrigin[1],rz=p[k+2]-scalpOrigin[2]
        x+=angular.y*rz-angular.z*ry
        y+=angular.z*rx-angular.x*rz
        z+=angular.x*ry-angular.y*rx
      }
      for(let d=0;d<3;d++){
        const initial=p[k+d],force=d===0?x:d===1?y:z
        p[k+d]+=((initial-prev[k+d])*drag+(force+inertia[d])*dt*dt)*w+(rest[k+d]-initial)*stiffnessForce
        prev[k+d]=initial
      }
    }
    for(const c of distances)c.lambda.fill(0)
    for(let pass=0;pass<4;pass++){
      for(const {span,len,lambda} of distances){
        const compliance=span===1?.0002:(1-stiffness)*.18+.002
        for(let n=0;n<count;n++){
          if(!len[n])continue
          const i=active[n],k=i*3,h=k-span*3
          const x=p[k]-p[h],y=p[k+1]-p[h+1],z=p[k+2]-p[h+2]
          const r=sqrt(x*x+y*y+z*z)||1e-7
          const dl=(len[n]-r-compliance*lambda[n])/(inv[i]+inv[i-span]+compliance)
          lambda[n]+=dl
          const a=dl/r*inv[i],b=dl/r*inv[i-span]
          p[k]+=x*a;p[k+1]+=y*a;p[k+2]+=z*a
          p[h]-=x*b;p[h+1]-=y*b;p[h+2]-=z*b
        }
      }
      for(let n=0;n<count;n++){
        const k=active[n]*3
        if(contact&&p[k+1]<1.53){
          const x=p[k],y=p[k+1],z=p[k+2]
          if(contact.project(p,k,.008)){
            prev[k]+=p[k]-x;prev[k+1]+=p[k+1]-y;prev[k+2]+=p[k+2]-z
            for(let d=0;d<3;d++)prev[k+d]+=.16*(p[k+d]-prev[k+d])
          }
        }
        for(let e=0;e<colliders.length;e++){
          const c=colliders[e]
          const y=p[k+1]-c[1]
          if(abs(y)>c[4])continue
          const x=p[k]-c[0],z=p[k+2]-c[2]
          const d=(x/c[3])**2+(y/c[4])**2+(z/c[5])**2
          if(d>=1||d<1e-9)continue
          const a=1/sqrt(d)-1
          p[k]+=x*a;p[k+1]+=y*a;p[k+2]+=z*a
        }
      }
    }
    for(let n=0;n<count;n++){
      const i=active[n]
      if(scalp){
        // A positional correction should not launch a strand on the next step.
        const k=i*3,x=p[k],y=p[k+1],z=p[k+2]
        scalp.project(p,k)
        prev[k]+=p[k]-x;prev[k+1]+=p[k+1]-y;prev[k+2]+=p[k+2]-z
      }
      for(let d=0;d<3;d++)delta[i*4+d]=p[3*i+d]-rest[3*i+d]
    }
  }
  return {step,p,delta}
}

export const shakeForce=t=>t<1.65?sin(12*t)*sin(Math.PI*t/1.65)*29:0
export function bakeMotion(styled,s,colliders,frames=90,scalp,contact){
  const solver=simulate(styled,s,colliders,scalp,contact),out=new Float32Array(frames*styled.out.length)
  for(let frame=0;frame<frames;frame++){
    for(let i=0;i<4;i++){
      const t=(4*frame+i)*dt
      solver.step(t,shakeForce(t))
    }
    out.set(solver.p,frame*styled.out.length)
  }
  return out
}
