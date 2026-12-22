import {Vector3} from 'three'
import {N,stride} from '../curves.js'

const {min,max,sqrt,sin,cos,atan2,PI}=Math
const end=N-1

// Right handed. A station stores T down the hair, N across the strip and
// B = T x N out of its face. Absolute positions and local distances are metres.
export function localOffset(frame,station,xyz,offset=0,result=[],start=0){
  const i=3*station,{centers:p,normals:n,binormals:b,tangents:t}=frame
  const x=xyz[offset]-p[i],y=xyz[offset+1]-p[i+1],z=xyz[offset+2]-p[i+2]
  result[start]=x*n[i]+y*n[i+1]+z*n[i+2]
  result[start+1]=x*b[i]+y*b[i+1]+z*b[i+2]
  result[start+2]=x*t[i]+y*t[i+1]+z*t[i+2]
  return result
}

export function worldPoint(frame,station,local,offset=0,result=[],start=0){
  const i=3*station,{centers:p,normals:n,binormals:b,tangents:t}=frame
  const x=local[offset],y=local[offset+1],z=local[offset+2]
  for(let d=0;d<3;d++)result[start+d]=p[i+d]+n[i+d]*x+b[i+d]*y+t[i+d]*z
  return result
}

function radial(v,p,i){
  // Continue the head as a cylinder below the ears.
  return v.set(p[i],max(0,p[i+1]-1.61),p[i+2]-.01).normalize()
}

function coordinates(centers){
  const array=()=>new Float32Array(centers.length)
  return {centers,tangents:array(),normals:array(),binormals:array()}
}

// One sweep over the flat 24-point arrays. Tangents bisect the two unit
// chords, so subdividing a segment after trimming cannot change a bend.
// Reuse each outgoing chord at the next station. No per-point allocations.
function trace(frame,rest,extraTwist){
  const {centers:p,tangents:T,normals:W,binormals:B}=frame
  for(let start=0;start<p.length;start+=stride){
    let ax=0,ay=0,az=0,px=0,py=0,pz=0,nx=0,ny=0,nz=0
    for(let i=start;i<start+stride;i+=3){
      let dx=0,dy=0,dz=0,k=i+3
      // Repeated knots occasionally occur at a shortened tip.
      for(;k<start+stride;k+=3){
        dx=p[k]-p[i];dy=p[k+1]-p[i+1];dz=p[k+2]-p[i+2]
        const length=sqrt(dx*dx+dy*dy+dz*dz)
        if(!length)continue
        dx/=length;dy/=length;dz/=length
        break
      }
      let tx=ax+dx,ty=ay+dy,tz=az+dz
      const length=sqrt(tx*tx+ty*ty+tz*tz)
      if(length>1e-5){
        tx/=length;ty/=length;tz/=length
      }else if(dx||dy||dz){
        tx=dx;ty=dy;tz=dz
      }else{tx=0;ty=-1;tz=0}
      if(k===i+3){
        ax=dx;ay=dy;az=dz
      }
      if(i===start){
        if(rest){
          px=rest.tangents[i];py=rest.tangents[i+1];pz=rest.tangents[i+2]
          nx=rest.normals[i];ny=rest.normals[i+1];nz=rest.normals[i+2]
        }else{
          const x=p[i],y=max(0,p[i+1]-1.61),z=p[i+2]-.01
          nx=y*tz-z*ty;ny=z*tx-x*tz;nz=x*ty-y*tx
          if(nx*nx+ny*ny+nz*nz<1e-12){
            if(Math.abs(tz)<.9){nx=-ty;ny=tx;nz=0}
            else{nx=tz;ny=0;nz=-tx}
          }
        }
      }
      // Shortest rotation taking the previous tangent to t. At a cusp,
      // keep the width axis and flip the face. Remove numerical drift.
      const d=1+px*tx+py*ty+pz*tz
      if(d>1e-6){
        const a=-(nx*tx+ny*ty+nz*tz)/d
        nx+=a*(px+tx);ny+=a*(py+ty);nz+=a*(pz+tz)
      }
      const projection=nx*tx+ny*ty+nz*tz
      nx-=projection*tx;ny-=projection*ty;nz-=projection*tz
      const inv=1/sqrt(nx*nx+ny*ny+nz*nz)
      nx*=inv;ny*=inv;nz*=inv
      px=tx;py=ty;pz=tz
      T[i]=tx;T[i+1]=ty;T[i+2]=tz
      const bx=ty*nz-tz*ny,by=tz*nx-tx*nz,bz=tx*ny-ty*nx
      // Twist is absolute relative to the transported basis. Keep the
      // unrolled axis for the next station to avoid integrating it twice.
      const angle=(rest?.twist[i/3]??0)+(extraTwist?.[i/3]??0)
      if(!Number.isFinite(p[i]+p[i+1]+p[i+2]+inv+angle))throw Error('Invalid lock station')
      const c=cos(angle),s=sin(angle)
      W[i]=c*nx+s*bx;W[i+1]=c*ny+s*by;W[i+2]=c*nz+s*bz
      B[i]=c*bx-s*nx;B[i+1]=c*by-s*ny;B[i+2]=c*bz-s*nz
    }
  }
  return frame
}

// Supply absolute deformed centers in the head frame and optional roll in
// radians per station. Pass the prior result back as target to reuse arrays.
export function transportFrames(rest,centers,target,extraTwist){
  if(centers.length!==rest.centers.length||extraTwist&&extraTwist.length!==centers.length/3)
    throw Error('Mismatched moving lock stations')
  if(target&&(target.tangents===rest.tangents||target.normals===rest.normals||target.binormals===rest.binormals))
    throw Error('Cannot overwrite rest frames')
  if(!target||target.tangents?.length!==centers.length)target=coordinates(centers)
  target.centers=centers
  return trace(target,rest,extraTwist)
}

// Determine the strip's roll from the dominant transverse spread of the
// actual hairs. Double angles make the principal *line* insensitive to sign.
// Favor radial facing where spread is round, small or poorly constrained.
function orient(frame,lock,out,members){
  const {centers:p,normals:n,binormals:b,twist}=frame
  const scores=new Float64Array(N*2),roll=new Float64Array(N)
  const radialDir=new Vector3(),u=new Vector3(),v=new Vector3(),q=[]
  for(let j=0;j<N;j++){
    const s=lock*N+j,i=3*s
    let xx=0,xy=0,yy=0
    for(const member of members){
      localOffset(frame,s,out,member*stride+j*3,q)
      const [x,y]=q
      xx+=x*x;xy+=x*y;yy+=y*y
    }
    radial(radialDir,p,i)
    const x=v.fromArray(b,i).dot(radialDir),y=-u.fromArray(n,i).dot(radialDir)
    const scale=1/(xx+yy+members.length*1e-6)
    scores[2*j]=(xx-yy)*scale+.32*(x*x-y*y)
    scores[2*j+1]=2*(xy*scale+.32*x*y)
  }
  let theta=0
  for(let j=0;j<N;j++){
    const i=j*2,f=max(0,i-2),l=min(i+2,2*end)
    const x=scores[f]+2*scores[i]+scores[l]
    const y=scores[f+1]+2*scores[i+1]+scores[l+1]
    if(x*x+y*y>1e-6){
      const desired=atan2(y,x)*.5
      const delta=desired+Math.round((theta-desired)/PI)*PI-theta
      theta+=j===0?delta:max(-.32,min(.32,delta))
    }
    roll[j]=theta
  }
  // Resolve the sign once for the whole strip. A per-station sign change
  // would cause crossed edges on the first bend away from the head.
  let facing=0
  for(let j=0;j<N;j++){
    const i=lock*stride+3*j
    radial(radialDir,p,i)
    facing+=v.fromArray(b,i).dot(radialDir)*cos(roll[j])-u.fromArray(n,i).dot(radialDir)*sin(roll[j])
  }
  for(let j=0;j<N;j++){
    const k=lock*N+j,i=k*3,angle=roll[j]+(facing<0?PI:0)
    const c=cos(angle),s=sin(angle)
    twist[k]=roll[j]-roll[0]
    for(let d=i;d<i+3;d++){
      const x=n[d],y=b[d]
      n[d]=c*x+s*y
      b[d]=c*y-s*x
    }
  }
}

function envelope(frame,lock,out,members){
  const {radii,coreRadii}=frame
  const width=new Float32Array(members.length),depth=new Float32Array(members.length)
  const q=[],last=members.length-1,core=Math.ceil(.95*members.length)-1
  for(let j=0;j<N;j++){
    const s=lock*N+j
    for(let m=0;m<members.length;m++){
      localOffset(frame,s,out,members[m]*stride+3*j,q)
      width[m]=Math.abs(q[0]);depth[m]=Math.abs(q[1])
    }
    width.sort();depth.sort()
    if(!Number.isFinite(width[last]+depth[last]))throw Error('Invalid lock envelope')
    // One fine hair of clearance, independent of optical thickness.
    radii[2*s]=width[last]+.00005
    radii[2*s+1]=depth[last]+.00005
    coreRadii[2*s]=width[core]+.00005
    coreRadii[2*s+1]=depth[core]+.00005
  }
}

// Ignore the root's single sweep over the skull when detecting waves.
// A ringlet also turns consistently around its axis, unlike a planar wave.
function kind(frame,lock,cut){
  if(cut==='braid'||cut==='tail')return cut
  if(frame.lengths[lock]<.07)return 'short'
  if(cut==='coils'||cut==='curl')return 'curl'
  if(cut==='waves')return 'wave'
  const {centers:p,tangents:t}=frame,base=lock*stride
  const first=base+3*8,last=base+3*end
  const a=new Vector3(),b=new Vector3(),cross=new Vector3()
  // Average away the single-station noise introduced by frizz. A large
  // sweep over the ear or around a shoulder alone isn't a repeated wave.
  function smooth(k){
    b.fromArray(t,k).multiplyScalar(2)
    b.add(a.fromArray(t,k-3)).add(a.fromArray(t,min(last,k+3))).normalize()
  }
  smooth(first)
  const start=b.clone(),prev=b.clone()
  const axis=new Vector3().fromArray(p,last).sub(new Vector3().fromArray(p,first)).normalize()
  let turn=0,spin=0
  for(let k=first+3;k<=last;k+=3){
    smooth(k)
    cross.crossVectors(prev,b)
    turn+=atan2(cross.length(),prev.dot(b))
    spin+=cross.dot(axis)
    prev.copy(b)
  }
  if(turn>3.8&&Math.abs(spin)>1.6)return 'curl'
  const bend=b.angleTo(start)
  return turn-bend>1?'wave':'straight'
}

function measure(frame,lock,cut){
  const {centers:p,arcLengths,u,curvature,tangents:t}=frame
  const base=lock*N
  let length=0
  for(let j=1;j<N;j++){
    const s=base+j,k=s*3
    const x=p[k]-p[k-3],y=p[k+1]-p[k-2],z=p[k+2]-p[k-1]
    const distance=sqrt(x*x+y*y+z*z)
    length+=distance
    arcLengths[s]=length
    const delta=(t[k]-t[k-3])**2+(t[k+1]-t[k-2])**2+(t[k+2]-t[k-1])**2
    curvature[s]=distance>1e-7?2*Math.asin(min(1,sqrt(delta)*.5))/distance:0
  }
  frame.lengths[lock]=length
  for(let j=0;j<N;j++)u[base+j]=length?arcLengths[base+j]/frame.lengths[lock]:j/end
  const type=frame.kinds[lock]=kind(frame,lock,cut)
  if(type==='tail'||type==='braid'){
    // Match the authored knot in curves.preset even with length edits.
    let nearest=Infinity
    for(let j=0;j<N;j++){
      const k=3*(base+j)
      const d=p[k]**2+(p[k+1]-1.675)**2+(p[k+2]+.126)**2
      if(d<nearest){nearest=d;frame.tie[lock]=j}
    }
  }
}

// The microgeometry stays on the exact original path. A smoother chain
// supplies the large-scale motion of coils and the free end of a braid.
function motionAxes(frame){
  const axes=frame.centers.slice(),scratch=new Float32Array(stride)
  for(let i=0;i<frame.kinds.length;i++){
    if(frame.kinds[i]!=='curl'&&frame.kinds[i]!=='braid')continue
    const a=axes.subarray(i*stride,(i+1)*stride)
    for(let pass=0;pass<5;pass++){
      scratch.set(a)
      for(let k=3*max(1,frame.tie[i]+1);k<stride-3;k++)
        a[k]=.25*(scratch[k-3]+scratch[k+3])+.5*scratch[k]
    }
  }
  return axes
}

export function buildFrames(input,clusters){
  const {out,ids,holds,zones,cut}=input
  const {groups,representatives}=clusters
  const count=groups.length,stations=count*N
  const frame={...coordinates(new Float32Array(stations*3)),
    radii:new Float32Array(stations*2),coreRadii:new Float32Array(stations*2),
    lengths:new Float32Array(count),holds:new Float32Array(count),zones:new Uint8Array(count),
    kinds:new Array(count),tie:new Int8Array(count).fill(-1),
    u:new Float32Array(stations),arcLengths:new Float32Array(stations),
    curvature:new Float32Array(stations),twist:new Float32Array(stations)}
  for(let i=0;i<count;i++){
    const rep=representatives[i],id=ids[rep]
    if(!groups[i].includes(rep)||!Number.isFinite(holds[id]))throw Error('Invalid lock representative')
    frame.holds[i]=max(0,min(1,holds[id]))
    frame.zones[i]=zones[id]
    // Keep the fitted path and the original sample times. Averaging across
    // a collar can push the spine inside the clothing or flatten a ringlet.
    frame.centers.set(out.subarray(rep*stride,(rep+1)*stride),i*stride)
  }
  trace(frame)
  for(let i=0;i<count;i++){
    measure(frame,i,cut)
    orient(frame,i,out,groups[i])
    envelope(frame,i,out,groups[i])
  }
  frame.axes=motionAxes(frame)
  return frame
}
