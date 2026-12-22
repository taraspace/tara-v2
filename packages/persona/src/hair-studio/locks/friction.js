// Head-local position friction on the lock envelope. The sample under a
// lock may move sideways even when the distance field is unchanged. The
// solver consumes one material displacement across all substeps of a key.
const {abs,min,max,sqrt}=Math
const N=24,h=.004
const contactBand=.002
export const maxFan=.4
export function packFan(fan){
  const bytes=new Uint8Array(fan.length)
  for(let i=0;i<fan.length;i++)bytes[i]=Math.round(min(1,max(0,fan[i]/maxFan))*255)
  return bytes
}

// Take one material sample per touching section. An overhanging lock can
// land on one edge of a sleeve while the center is still clear.
export function lockFriction(frames,p,delta,{margin,foot,railGap},stats){
  const {centers:rest,kinds,tangents}=frames
  const count=p.length/3
  const fan=new Float32Array(count),sliding=new Uint8Array(count)
  const impulse=new Float32Array(p.length),target=new Float32Array(count)
  const belt=new Float32Array(3),normal=new Float32Array(p.length)
  const active=new Uint8Array(count),grip=new Float32Array(kinds.length),spread=new Float32Array(kinds.length)
  for(let i=0;i<kinds.length;i++){
    // Loose straight locks open across the grain. A coil deforms mostly
    // at its axis, a braid retains its weave even when dragged sideways.
    const kind=kinds[i]
    grip[i]=kind==='curl' ? .81 : kind==='braid' ? .78 : kind==='short' ? .56 : 1
    spread[i]=kind==='curl' ? .08 : kind==='braid' ? 0 : kind==='wave' ? .55 : kind==='short' ? .22 : 1
  }
  function awake(field,a,b){
    if(!field?.moving||!field.motion||!field.gap)return false
    for(let i=a;i<b;i++){
      const k=3*i,j=4*i,edge=foot[j+3]>0
      const x=p[k]+(edge?foot[j]:0),y=p[k+1]+(edge?foot[j+1]:0),z=p[k+2]+(edge?foot[j+2]:0)
      if(y>1.53||field.gap(x,y,z)>(edge?railGap:margin[i])+contactBand)continue
      if(field.motion(x,y,z,belt)&&
        abs(belt[0])+abs(belt[1])+abs(belt[2])>.00008)return true
    }
    return false
  }

  function correct(field,a,b,scale,friction,dirty,gaps,hit){
    const l=b/N-1
    let peak=0,remains=false
    for(let i=a;i<b;i++){
      const k=3*i,j=4*i,edge=foot[j+3]>0
      const x=p[k]+(edge?foot[j]:0),y=p[k+1]+(edge?foot[j+1]:0),z=p[k+2]+(edge?foot[j+2]:0)
      const clearance=edge?railGap:margin[i]
      const old=active[i]
      target[i]=0
      active[i]=0
      impulse[k]=impulse[k+1]=impulse[k+2]=0
      if(fan[i]>0)remains=true
      if(!field?.gap||y>1.53||(!edge&&!hit[i]&&gaps[i]>clearance+contactBand+.0015)){
        sliding[i]=0;continue
      }
      const gap=field.gap(x,y,z)
      if(gap>clearance+contactBand||gap<-.002){sliding[i]=0;continue}
      // Use the gradient, never the swept direction of a rail correction.
      // Cache one normal per touching station across the intervening ticks.
      if(dirty||old!==(edge?2:1)||hit[i]===1&&abs(gaps[i]-gap)>.002){
        const nx=field.gap(x+h,y,z)-field.gap(x-h,y,z)
        const ny=field.gap(x,y+h,z)-field.gap(x,y-h,z)
        const nz=field.gap(x,y,z+h)-field.gap(x,y,z-h)
        const d2=nx*nx+ny*ny+nz*nz
        if(d2<1e-10){sliding[i]=0;continue}
        const r=1/sqrt(d2)
        normal[k]=nx*r;normal[k+1]=ny*r;normal[k+2]=nz*r
      }
      const nx=normal[k],ny=normal[k+1],nz=normal[k+2]
      active[i]=edge?2:1
      if(!friction){sliding[i]=0;continue}
      // A missing material correspondence is the first pose, a topology
      // change or an uncovered region. Never reuse another point's motion.
      const material=scale&&field.motion?field.motion(x,y,z,belt):0
      const f=material?scale:0
      let dx=p[k]-rest[k]-delta[j]-belt[0]*f
      let dy=p[k+1]-rest[k+1]-delta[j+1]-belt[1]*f
      let dz=p[k+2]-rest[k+2]-delta[j+2]-belt[2]*f
      const into=nx*dx+ny*dy+nz*dz
      dx-=nx*into;dy-=ny*into;dz-=nz*into
      const tx=tangents[k],ty=tangents[k+1],tz=tangents[k+2]
      const dt=tx*nx+ty*ny+tz*nz
      const along=(dx*tx+dy*ty+dz*tz)/max(.1,1-dt*dt)
      // Allow easier lengthwise slip. Lateral traction carries the lower
      // lengths into a bend rather than elongating the lock along its axis.
      const cross=abs(dx*(ty*nz-tz*ny)+dy*(tz*nx-tx*nz)+dz*(tx*ny-ty*nx))
      dx-=.55*along*(tx-dt*nx);dy-=.55*along*(ty-dt*ny);dz-=.55*along*(tz-dt*nz)
      const dist=sqrt(dx*dx+dy*dy+dz*dz)
      const weight=min(1,max(0,1-(gap-clearance)/contactBand))
      // A small resting preload keeps pressure meaningful on the voxelized
      // skin after projection. Limit the impulse even at a discontinuity.
      const indentation=edge?foot[j+3]:max(0,margin[i]-gaps[i])
      const pressure=min(.0038,.0011+.91*min(.003,indentation))
      const limit=weight*friction*grip[l]*(material===2?1.28:1)*pressure
      const slide=dist>limit*(sliding[i] ? .77 : 1.14)
      const amount=dist<1e-8?0:slide?min(1,.65*limit/dist):1
      sliding[i]=slide?1:0
      if(slide)stats.sliding++
      else stats.gripping++
      impulse[k]=-amount*dx;impulse[k+1]=-amount*dy;impulse[k+2]=-amount*dz
      peak=max(peak,amount*dist)
      // Estimate the differential drag across the contacting bundle, with
      // a low-pass release. Folds and angular motion keep their own roll.
      const lateral=min(1,(cross*amount+.32*min(1,friction)*min(.003,cross))*420)
      target[i]=maxFan*weight*spread[l]*lateral
    }
    if(peak===0&&!remains)return 0
    // Spread local bends over neighbors; never bleed through roots or ties.
    // A broad contact translates as a unit and its loose end lags behind.
    const first=3*a,last=3*(b-1)
    for(let i=a;i<b;i++){
      const k=i*3,prev=max(first,k-3),next=min(last,k+3)
      const t=(i-a+1)*.35
      const w=min(1,t)
      for(let d=0;d<3;d++){
        p[k+d]+=w*(.54*impulse[k+d]+.23*(impulse[prev+d]+impulse[next+d]))
      }
      const goal=w*(.54*target[i]+.23*(target[prev/3]+target[next/3]))
      const nextFan=fan[i]+(goal-fan[i])*(goal>fan[i] ? .29 : .14)
      fan[i]=nextFan>.0004?nextFan:0
    }
    return peak
  }
  return {fan,awake,correct,active,normal,state:{fan,sliding,frictionNormal:normal,frictionActive:active}}
}

// Turn the original helical chord by the shortest rotation taking its
// rest axis to the moved axis. Transport the whole chord, so bending the
// cylinder never stretches a ringlet. The physics state stays unmodified.
// centers must be a separate working array with rest + xyz displacement.
export function followCurlAxes(frames,centers){
  const {centers:rest,axes,kinds}=frames
  if(!axes||!kinds)return centers
  for(let l=0;l<kinds.length;l++){
    if(kinds[l]!=='curl')continue
    const start=l*3*N,end=start+3*N
    let dx=centers[start]-rest[start],dy=centers[start+1]-rest[start+1],dz=centers[start+2]-rest[start+2]
    for(let k=start+3;k<end;k+=3){
      const x=rest[k]-rest[k-3],y=rest[k+1]-rest[k-2],z=rest[k+2]-rest[k-1]
      let ux=axes[k]-axes[k-3],uy=axes[k+1]-axes[k-2],uz=axes[k+2]-axes[k-1]
      let vx=ux-dx,vy=uy-dy,vz=uz-dz
      dx=centers[k]-rest[k];dy=centers[k+1]-rest[k+1];dz=centers[k+2]-rest[k+2]
      vx+=dx;vy+=dy;vz+=dz
      const u=sqrt(ux*ux+uy*uy+uz*uz),v=sqrt(vx*vx+vy*vy+vz*vz)
      let a=0,b=0
      if(min(u,v)>1e-7){
        ux/=u;uy/=u;uz/=u;vx/=v;vy/=v;vz/=v
        const d=1+ux*vx+uy*vy+uz*vz
        if(d>1e-5){
          const t=ux*x+uy*y+uz*z
          a=(t+vx*x+vy*y+vz*z)/d
          b=2*t-a
        }
      }
      centers[k]=centers[k-3]+x+b*vx-a*ux
      centers[k+1]=centers[k-2]+y+b*vy-a*uy
      centers[k+2]=centers[k-1]+z+b*vz-a*uz
    }
  }
  return centers
}
