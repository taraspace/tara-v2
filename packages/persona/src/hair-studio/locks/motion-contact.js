// Work on the moving lock envelope, before individual hairs are expanded.
// Use center, rail and chord probes in the same skull space as the rest fit.
const {abs,max,min,sqrt}=Math
const N=24
const railGap=.005

export function lockContacts(frames,positions,scalp,colliders,stats){
  const {normals,binormals}=frames,radii=frames.coreRadii??frames.radii
  const p=positions,point=new Float32Array(3)
  const count=p.length/3
  const width=new Float32Array(count),margin=new Float32Array(count)
  // Tangent support plane fitted to the last exact projection. Only valid
  // within a fraction of one cell and for the current dressed surface.
  const depth=new Float32Array(count),normal=new Float32Array(p.length)
  const anchorTwist=new Float32Array(count/N).fill(2),torque=new Float32Array(count/N)
  const trial=new Float32Array(p.length)
  const surfaceGap=new Float32Array(count).fill(.06)
  // Store the loaded edge only when it touches more firmly than the
  // center. Friction can then use that same surface point and pressure.
  // The fourth component is the edge's pre-projection indentation.
  const foot=new Float32Array(count*4)
  let lastProbeGap
  for(let i=0;i<count;i++){
    // The bulk moves with the centerline. Outlying fibers are not an
    // incompressible hull that can lever a whole lock off a shoulder.
    width[i]=min(.012,radii[i*2])
    // Leave a 7 mm shoulder buffer for the fitted section, growing
    // with core depth. Probe free edges and inter-station chords at 5 mm.
    margin[i]=.007+min(.006,radii[i*2+1])
  }
  function awake(field,start,end){
    if(!field?.gap)return true
    for(let i=start;i<end;i++){
      const k=3*i
      if(trial[k+1]>1.53)continue
      const j=i*4
      if(foot[j+3]&&abs(field.gap(p[k]+foot[j],p[k+1]+foot[j+1],p[k+2]+foot[j+2])-railGap)>.00025)
        return true
      const d=field.gap(trial[k],trial[k+1],trial[k+2])
      if(d<margin[i]+width[i]+.012||surfaceGap[i]<margin[i]+width[i]+.012){
        if(abs(d-surfaceGap[i])>.00025)return true
      }
    }
    return false
  }

  // Project a sample of the cross-section. Move the adjacent centers with
  // the minimum-norm correction that places the material point on the surface.
  function probe(field,k,u,x,y,z,clearance,pinned){
    lastProbeGap=field.gap?field.gap(x,y,z):Infinity
    if(field.gap&&lastProbeGap>=clearance)return 0
    point[0]=x;point[1]=y;point[2]=z
    field.project(point,0,clearance)
    const dx=point[0]-x,dy=point[1]-y,dz=point[2]-z
    const w=pinned?0:1-u,inv=1/(w*w+u*u)
    const a=w*inv,b=u*inv
    if(w){p[k-3]+=a*dx;p[k-2]+=a*dy;p[k-1]+=a*dz}
    p[k]+=b*dx;p[k+1]+=b*dy;p[k+2]+=b*dz
    return abs(dx)+abs(dy)+abs(dz)
  }
  function resolve(field,start,end,twist,hit,dirty){
    const l=end/N-1
    let peak=0,lastGap=Infinity
    if(!dirty&&abs(twist-anchorTwist[l])<.06){
      let changed=false
      for(let k=start*3;k<end*3;k+=3){
        const x=trial[k]-p[k],y=trial[k+1]-p[k+1],z=trial[k+2]-p[k+2]
        if(x*x+y*y+z*z>.0015*.0015){changed=true;break}
      }
      if(!changed){
        for(let i=start;i<end;i++){
          const k=i*3,a=normal[k],b=normal[k+1],c=normal[k+2]
          if(!depth[i])continue
          const push=depth[i]+(trial[k]-p[k])*a+(trial[k+1]-p[k+1])*b+(trial[k+2]-p[k+2])*c
          if(push<=0)continue
          p[k]+=a*push;p[k+1]+=b*push;p[k+2]+=c*push
          hit[i]=1
          peak=max(peak,push)
        }
        return peak
      }
    }
    anchorTwist[l]=twist
    for(let k=start*3;k<end*3;k++)trial[k]=p[k]
    let roll=0,edges=0
    for(let i=start;i<end;i++){
      const k=i*3,x=p[k],y=p[k+1],z=p[k+2]
      foot[i*4+3]=0
      if(y>1.475){
        // The polar scalp field includes the jaw and ear rim, while explicit
        // ear colliders also protect the concave area immediately behind it.
        if(scalp&&x*x+(y-1.61)**2+(z-.01)**2<.04)scalp.project(p,k,.002)
        for(let j=0;j<colliders.length;j++){
          const ell=colliders[j]
          if(abs(p[k+1]-ell[1])>ell[4])continue
          const a=p[k]-ell[0],b=p[k+1]-ell[1],d=p[k+2]-ell[2]
          const r2=(a/ell[3])**2+(b/ell[4])**2+(d/ell[5])**2
          if(r2>=1)continue
          if(r2<1e-12){p[k]+=ell[0]<0?-ell[3]:ell[3];continue}
          const scale=1/sqrt(r2)-1
          p[k]+=a*scale;p[k+1]+=b*scale;p[k+2]+=d*scale
        }
      }
      let push=0
      if(field&&p[k+1]<=1.53){
        const w=width[i],m=margin[i]
        const d=surfaceGap[i]=field.gap?field.gap(p[k],p[k+1],p[k+2]):0
        if(d<m)field.project(p,k,m)
        if(w>.002&&d<m+w+.002){
          // Rotate the rest rail onto the local moved tangent, then
          // measure the torque from unequal pressure on the two edges.
          const t=twist*(i-start+1)/(end-start),c=Math.cos(t),s=Math.sin(t)
          const k1=i+1===end?k:k+3
          const tx=p[k1]-p[k-3],ty=p[k1+1]-p[k-2],tz=p[k1+2]-p[k-1]
          const inv=1/sqrt(tx*tx+ty*ty+tz*tz+1e-16)
          let nx=c*normals[k]+s*binormals[k]
          let ny=c*normals[k+1]+s*binormals[k+1]
          let nz=c*normals[k+2]+s*binormals[k+2]
          const along=(nx*tx+ny*ty+nz*tz)*inv*inv
          nx-=tx*along;ny-=ty*along;nz-=tz*along
          const scale=w/sqrt(nx*nx+ny*ny+nz*nz+1e-16)
          nx*=scale;ny*=scale;nz*=scale
          stats.rails+=2
          const ax=p[k],ay=p[k+1],az=p[k+2]
          push=probe(field,k,1,ax+nx,ay+ny,az+nz,railGap,false)
          const positive=lastProbeGap
          const bx=p[k],by=p[k+1],bz=p[k+2]
          push=max(push,probe(field,k,1,bx-nx,by-ny,bz-nz,railGap,false))
          const indentation=railGap-min(positive,lastProbeGap)
          if(indentation>max(0,m-d)){
            const j=i*4,side=positive<lastProbeGap?1:-1
            foot[j]=side*nx;foot[j+1]=side*ny;foot[j+2]=side*nz
            foot[j+3]=indentation
          }
          if(push>1e-7){
            const dx=2*bx-ax-p[k],dy=2*by-ay-p[k+1],dz=2*bz-az-p[k+2]
            roll+=((ty*nz-tz*ny)*dx+(tz*nx-tx*nz)*dy+(tx*ny-ty*nx)*dz)*inv/(w*w)
            edges++
          }
        }
        // A wide collar can cross a clear chord. Never skip its first
        // interval merely because the previous endpoint is above the grid.
        const dx=p[k]-p[k-3],dy=p[k+1]-p[k-2],dz=p[k+2]-p[k-1]
        const length2=dx*dx+dy*dy+dz*dz
        const near=min(lastGap,d)-m-.005
        if(length2>.000036&&(near<=0||near*near<=length2)){
          const divisions=length2>.000576?4:2
          stats.chords+=divisions-1
          for(let h=1;h<divisions;h++){
            const u=h/divisions
            const v=probe(field,k,u,p[k-3]+(p[k]-p[k-3])*u,p[k-2]+(p[k+1]-p[k-2])*u,
              p[k-1]+(p[k+2]-p[k-1])*u,.005,i===start)
            if(v&&i>start)hit[i-1]=1
            push=max(push,v)
          }
        }
        lastGap=d
      }else lastGap=Infinity
      push=max(push,abs(x-p[k])+abs(y-p[k+1])+abs(z-p[k+2]))
      if(push>1e-7){hit[i]=1;peak=max(peak,push)}
    }
    for(let i=start;i<end;i++){
      const k=3*i
      const x=p[k]-trial[k],y=p[k+1]-trial[k+1],z=p[k+2]-trial[k+2]
      const r=sqrt(x*x+y*y+z*z),inv=r>1e-7?1/r:0
      depth[i]=inv?r:0
      normal[k]=x*inv;normal[k+1]=y*inv;normal[k+2]=z*inv
    }
    torque[l]=edges?min(1,max(-1,roll/edges)):0
    return peak
  }
  return {awake,resolve,torque,margin,foot,railGap,state:{surfaceGap,depth,normal,trial,anchorTwist,torque,foot}}
}
