import {smooth} from '../portrait/surface.js'

// Each segment votes for an unoriented line. Interpolate the six entries
// of the symmetric tangent tensor instead of averaging signed directions.
// A strand can follow a curl back through the same region in reverse.
export function alignFlow(fibers,N,inner){
  const stride=3*N
  const {max,min,sqrt,ceil}=Math
  const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity]
  if(!fibers.length)return
  for(let i=0;i<fibers.length;i+=3)for(let d=0;d<3;d++){
    lo[d]=min(lo[d],fibers[i+d]);hi[d]=max(hi[d],fibers[i+d])
  }
  const span=hi.map((v,d)=>v-lo[d])
  // Bound scratch space even for an unusually large imported mesh.
  const scale=1/max(inner ? .007 : .006,max(...span)/80)
  const [w,h,l]=span.map(a=>ceil(a*scale)+2),plane=w*h
  const field=new Float32Array(plane*l*6),tensor=new Float64Array(6)
  const delta=new Float64Array(stride),inverse=new Float64Array(N)
  // At import the paths come straight from the solver. After fanning,
  // let the original detail strands direct the inner fill. They cast
  // four times the vote and can move at most a quarter as far.
  const stiffness=inner?10:6,reach=inner ? .005 : .0015
  for(let j=1;j<N;j++){
    const diagonal=1+stiffness*(j===N-1?1:2)
    inverse[j]=1/(diagonal-stiffness**2*inverse[j-1])
  }

  // Penalize abrupt changes of direction independent of sample spacing.
  // The second pass can skip a strand if following its neighbours would
  // put a sharper fold in it, particularly where a curl doubles back.
  function bendCost(i,gain){
    let x=0,y=0,z=0,energy=0
    for(let j=3;j<stride;j+=3){
      const p=i+j
      const a=fibers[p]-fibers[p-3]+gain*(delta[j]-delta[j-3])
      const b=fibers[p+1]-fibers[p-2]+gain*(delta[j+1]-delta[j-2])
      const c=fibers[p+2]-fibers[p-1]+gain*(delta[j+2]-delta[j-1])
      const inv=1/sqrt(a*a+b*b+c*c+1e-12)
      if(j>3){
        const angle=1-(x*a+y*b+z*c)*inv
        energy+=angle*angle
      }
      x=a*inv;y=b*inv;z=c*inv
    }
    return energy
  }

  function pass(deposit){
    for(let i=0;i<fibers.length;i+=stride){
      const fill=inner?.[i/stride]
      delta.fill(0)
      for(let j=3;j<stride;j+=3){
        const k=i+j,a=fibers[k]-fibers[k-3],b=fibers[k+1]-fibers[k-2],c=fibers[k+2]-fibers[k-1]
        const length=sqrt(a*a+b*b+c*c)
        if(length<1e-7)continue
        const x=(fibers[k]-.5*a-lo[0])*scale,y=(fibers[k+1]-.5*b-lo[1])*scale,z=(fibers[k+2]-.5*c-lo[2])*scale
        if(x<0||x>=w-1||y<0||y>=h-1||z<0||z>=l-1)continue
        const base=(x|0)+(y|0)*w+(z|0)*plane,u=x-(x|0),v=y-(y|0),t=z-(z|0)
        if(deposit){
          // Length weighting keeps a short wisp from dominating a long span.
          tensor[0]=a*a/length;tensor[1]=b*b/length;tensor[2]=c*c/length
          tensor[3]=a*b/length;tensor[4]=a*c/length;tensor[5]=b*c/length
        }else tensor.fill(0)
        for(let n=0;n<8;n++){
          const p=6*(base+(n&1)+(n&2?w:0)+(n&4?plane:0))
          const weight=(n&1?u:1-u)*(n&2?v:1-v)*(n&4?t:1-t)
          if(deposit)for(let d=0;d<6;d++)field[p+d]+=weight*tensor[d]*(fill ? .25 : 1)
          else for(let d=0;d<6;d++)tensor[d]+=weight*field[p+d]
        }
        if(deposit)continue
        const xx=tensor[0],yy=tensor[1],zz=tensor[2],xy=tensor[3],xz=tensor[4],yz=tensor[5]
        const mass=xx+yy+zz
        const order=sqrt(max(0,1.5*(xx*xx+yy*yy+zz*zz+2*(xy*xy+xz*xz+yz*yz))/(mass*mass+1e-13)-.5))
        // Two power iterations seeded with the original tangent. Back off at
        // crossings, in sparse areas, and on a different layer of a curl.
        const r=xx*a+xy*b+xz*c,s=xy*a+yy*b+yz*c,q=xz*a+yz*b+zz*c
        const dx=xx*r+xy*s+xz*q,dy=xy*r+yy*s+yz*q,dz=xz*r+yz*s+zz*q
        const m=length/max(1e-14,sqrt(dx*dx+dy*dy+dz*dz))
        const cosine=(a*dx+b*dy+c*dz)*m/(length*length)
        const f=min(1,max(0,(order-.16)/.59))
        const follow=f*f*(3-2*f)*min(1,max(0,(cosine-.08)*2))*min(1,mass/.03)
        for(let d=0;d<3;d++){
          const p=k+d,original=fibers[p]-fibers[p-3],target=(d===0?dx:d===1?dy:dz)*m
          const before=j>=6?fibers[p-3]-fibers[p-6]:original
          const after=j<stride-3?fibers[p+3]-fibers[p]:original
          const bend=(inner ? .73 : .34)*(1-.5*follow)*(.5*(before+after)-original)
          const change=stiffness*(follow*(target-original)+bend)
          delta[j+d]+=change;delta[j-3+d]-=change
        }
      }
      if(deposit)continue
      // Least squares on desired segment changes with a soft anchor at
      // every original point and a fixed root. Solve the tridiagonal
      // system, then bound displacement as a fraction of each local span.
      delta[0]=delta[1]=delta[2]=0
      for(let j=3;j<stride;j++)delta[j]=(delta[j]+stiffness*delta[j-3])*inverse[j/3|0]
      for(let j=stride-4;j>=3;j--)delta[j]+=stiffness*inverse[j/3|0]*delta[j+3]
      if(inner){
        // Fade the adjustment back to zero at the tip. Filter both ways
        // so a sharp correction does not leave a kink at either anchor.
        for(let j=0;j<3;j++){
          const shift=delta[stride-3+j]
          for(let k=3;k<stride;k+=3)delta[k+j]-=shift*smooth(.65,1,k/(stride-3))
        }
        for(let j=3;j<stride-3;j++)delta[j]+=(delta[j-3]-delta[j])*.18
        for(let j=stride-4;j>=3;j--)delta[j]+=(delta[j+3]-delta[j])*.18
      }
      let gain=1
      for(let j=3;j<stride;j+=3){
        const x=delta[j],y=delta[j+1],z=delta[j+2]
        const u=x-delta[j-3],v=y-delta[j-2],t=z-delta[j-1]
        const k=i+j,a=fibers[k]-fibers[k-3],b=fibers[k+1]-fibers[k-2],c=fibers[k+2]-fibers[k-1]
        gain=min(gain,reach**2/(x*x+y*y+z*z+1e-20),.25*(a*a+b*b+c*c)/(u*u+v*v+t*t+1e-20))
      }
      gain=sqrt(gain)*(inner&&!fill ? .25 : 1)
      if(inner&&bendCost(i,gain)>bendCost(i,0))continue
      for(let j=3;j<stride;j++)fibers[i+j]+=delta[j]*gain
    }
  }
  pass(true)
  pass(false)
}
