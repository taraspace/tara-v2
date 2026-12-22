import * as T from 'three'
import {N,stride,accentMask} from './curves.js'
import {groupTracks} from './locks/cluster.js'
import {bakeOptics} from './locks/optics.js'
import {buildFrames} from './locks/frames.js'
import {lockInput} from './locks/session.js'
import {guideWidth} from './guide-width.js'
import {pigmentSampler,rootLength} from './root-pigment.js'
import {scalpOrigin} from './scalp-field.js'
import {illustratedMesh} from './anime-lighting.js'
import {illustratedMotion} from './anime-motion.js'

const end=N-1,rows=end*2+1,sides=14,points=rows*sides
const {max,min,sqrt}=Math
const ring=Array.from({length:sides},(_,i)=>[Math.cos(i*2*Math.PI/sides),Math.sin(i*2*Math.PI/sides)])
const {smoothstep,clamp}=T.MathUtils

// A bounded, uniformly spaced sample of the actual fitted followers. Keep
// original fiber IDs for motion, contact offsets and lock palette lookups.
function sample(base,styled,fibers){
  const input=lockInput(base,styled,fibers)
  const primary=input.wisps&&Array.from(input.ids.keys()).filter(i=>!input.wisps[i])
  const count=primary?.length||input.ids.length,n=min(count,4096)
  const source=new Uint16Array(n),out=new Float32Array(n*stride)
  for(let i=0;i<n;i++){
    const k=Math.floor((i+.5)*count/n)
    const id=source[i]=primary?.length?primary[k]:k
    out.set(input.out.subarray(id*stride,(id+1)*stride),i*stride)
  }
  input.out=out
  for(const key of ['ids','keys','sourceLocks','inner']){
    const a=input[key]
    if(a)input[key]=a.constructor.from(source,i=>a[i])
  }
  return {input,source}
}

// Let the last part of a lock follow a coherent subset of its actual
// ends, instead of sending every point to the middle of the cut.
function sweepTip(lock,frame,i,out){
  const {members,seed}=lock,n=members.length
  if(n<8||frame.tie[i]>=0||frame.kinds[i]==='curl')return
  const {centers:p,normals:u,tangents:v,binormals:b}=frame
  const base=i*stride,k=base+3*end,q=k-12
  let bend=0
  for(let d=0;d<3;d++)bend+=(p[k+d]-2*p[q+d]+p[q+d-12])*u[q+d]
  const broad=frame.coreRadii[2*(i*N+end-5)]
  const wide=smoothstep(broad/frame.lengths[i],.055,.14)
  const side=(wide<.45&&Math.abs(bend)>.003?Math.sign(bend):seed<.5?-1:1)*(lock.accent?-1:1)
  const paths=members.map(m=>{
    const a=m*stride+3*end
    let x=0,y=0
    for(let d=0;d<3;d++){
      const r=out[a+d]-p[k+d]
      x+=r*u[q+d];y+=r*v[q+d]
    }
    return {x,y,score:side*x+(lock.accent ? .86 : .23-.65*seed)*y}
  }).sort((a,b)=>a.score-b.score)
  const lo=Math.floor(.72*n),hi=Math.ceil(.96*n)
  let x=0,y=0
  for(let a=lo;a<hi;a++){x+=paths[a].x;y+=paths[a].y}
  const limit=clamp(broad,.005,.020-.008*wide)
  x=clamp(x/(hi-lo)*(1.18-.5*wide),-limit,limit)
  y=clamp(y/(hi-lo),-.009+.003*wide,lock.accent ? .011 : .008-.003*wide)
  for(let j=11;j<N;j++){
    const s=base+j*3,t=(j-11)/(end-11)
    const curve=t*t*(1.85*t-.85)*(1.-wide)+smoothstep(t,.26,1.09)*wide
    const lift=lock.accent ? .004*smoothstep(t,.0,.72) : 0
    for(let d=0;d<3;d++)p[s+d]+=curve*u[q+d]*x+t*t*v[q+d]*y+lift*b[q+d]
  }
}

function bundles(base,styled,fibers){
  const {input,source}=sample(base,styled,fibers),{out,ids}=input
  const target=clamp(Math.round(sqrt(ids.length)*1.68),12,112)
  // Reuse the grouping used by motion to retain the part, shoulder
  // route, pin bands and bends along the full path. Sparse flyaways
  // do not warrant an opaque silhouette of their own.
  const {nodes}=groupTracks(input,target)
  const locks=nodes.filter(node=>node.members.length>=Math.floor(ids.length*.0014))
  const centers=new Float32Array(stride)
  for(const lock of locks){
    const {members,rep}=lock
    for(let j=0;j<N;j++){
      const a=3*j,k=rep*stride+a
      let x=0,y=0,z=0,w=0
      for(const m of members){
        const b=m*stride+a
        const dx=out[b]-out[k],dy=out[b+1]-out[k+1],dz=out[b+2]-out[k+2]
        const q=1/(1+1100*(dx*dx+dy*dy+dz*dz))
        x+=q*out[b];y+=q*out[b+1];z+=q*out[b+2];w+=q
      }
      centers[a]=x/w;centers[a+1]=y/w;centers[a+2]=z/w
    }
    // The sample belongs to this preview. Replace just its representative
    // with a fair curve and transport the true transverse spread around it.
    const s=rep*stride
    out.set(centers,s)
    for(let k=3;k<stride-3;k++)out[s+k]=.25*(centers[k-3]+centers[k+3])+.50*centers[k]
    lock.guides=Uint16Array.from(members,m=>ids[m])
    lock.paths=Uint16Array.from(members,m=>source[m])
  }
  const clusters={groups:locks.map(l=>l.members),representatives:locks.map(l=>l.rep)}
  let rest=buildFrames(input,clusters)
  const count=locks.length
  for(let i=0;i<count;i++){
    const span=rest.coreRadii[2*(i*N+end-5)]
    if(locks[i].members.length<28||rest.tie[i]>=0||span<.016||span<.135*rest.lengths[i])continue
    locks.push({...locks[i],accent:true,parent:i})
    clusters.groups.push(locks[i].members);clusters.representatives.push(locks[i].rep)
  }
  if(count<locks.length)rest=buildFrames(input,clusters)
  const light=bakeOptics(fibers,clusters,rest).sheen
  for(let i=0;i<locks.length;i++){
    const lock=locks[i],start=i*N
    const seed=lock.seed=(((lock.parent??i)+1)*.61803399)%1
    sweepTip(lock,rest,i,out)
    lock.endShift=fibers.times?0:seed-.5
    lock.widths=new Float32Array(2*N)
    lock.reach=Float32Array.from({length:N},(_,j)=>light[4*(start+j)+3]/255)
    const weight=clamp(sqrt(lock.members.length*target/ids.length),.48,1.25)
    const girth=weight*(.68+.32*smoothstep(rest.lengths[i],.07,.28))
    const low=lock.low=rest.tie[i]>=0?0:1-smoothstep(rest.centers[start*3+1]-scalpOrigin[1],.022,.076)
    // A sparse groom has fewer clusters to bridge the part. Increase
    // overlap only where they emerge and keep pulled-back edges thin.
    const overlap=rest.tie[i]>=0 ? .22 : 1-.40*smoothstep(ids.length,800,4096)
    const root=rest.tie[i]>=0 ? .86 : .65+.35*overlap
    for(let j=0;j<N;j++){
      const t=j/end,q=start+j,c=rest.coreRadii
      const w=clamp(.24*c[2*max(start,q-1)]+.52*c[2*q]+.24*c[2*min(start+end,q+1)],.008,.026)
      const d=clamp(.24*c[2*max(start,q-1)+1]+.52*c[2*q+1]+.24*c[2*min(start+end,q+1)+1],.004,.014)
      const tail=clamp((.22+.10*seed)*rest.lengths[i]+.026,.046,.113+.035*seed)
      const time=(1-t)/(.31+.21*seed)
      const distance=(rest.lengths[i]-rest.arcLengths[q])/tail
      const a=min(1,.78*time+.22*distance)
      const taper=a*(1.44-.44*a)
      const crown=1.-.24*smoothstep(rest.centers[q*3+1],1.675,1.735)
      const emerge=1-.58*low*(1-smoothstep(rest.arcLengths[q],.022,.082))
      const shape=crown*emerge*(root+(1-root)*smoothstep(t,0,.16))*taper*(1+.1*(1-taper))*(lock.accent ? .57 : 1)
      lock.widths[2*j]=max(.00005,(.005+.82*w)*(.61+.39*girth)*shape)
      const lift=1-(.81-.60*overlap)*(1-smoothstep(t,0,.12))
      lock.widths[2*j+1]=max(.00005,(.0028+.77*d)*(.60+.40*girth)*shape*lift)
    }
  }
  return {locks,rest}
}

// Keep ribbons solid in depth. Each section is a closed, flattened oval.
// A second row between samples follows the cubic, including at tight curls.
function geometry(locks){
  const g=new T.BufferGeometry(),count=locks.length*points
  for(const key of ['position','normal','guide','color','stroke']){
    const size=key==='stroke'?4:3
    const a=new T.BufferAttribute(new Float32Array(count*size),size)
    g.setAttribute(key,a)
  }
  const triangles=[]
  for(let i=0;i<locks.length;i++){
    const start=i*points
    const {reach,seed}=locks[i]
    for(let j=0;j<rows;j++){
      const q=j>>1,light=j%2 ? .5*(reach[q]+reach[q+1]) : reach[q]
      for(let m=0;m<sides;m++)g.attributes.stroke.setXYZW(start+j*sides+m,ring[m][0],j/(rows-1),seed,light)
    }
    for(let j=0;j<rows-1;j++)for(let a=0;a<sides;a++){
      const v=start+j*sides+a,w=start+j*sides+(a+1)%sides
      triangles.push(v,w,v+sides,w,w+sides,v+sides)
    }
    const last=start+(rows-1)*sides
    for(let a=1;a<sides-1;a++)triangles.push(start,start+a+1,start+a,last,last+a,last+a+1)
  }
  g.setIndex(triangles)
  return g
}

function colorize(g,locks,rest,look){
  const {groom,hairColor}=look,dye=accentMask(groom),pigment=pigmentSampler(groom,new T.Color(hairColor))
  const color=g.attributes.color
  for(let i=0;i<locks.length;i++){
    const lock=locks[i],ids=lock.guides
    let weight=0,length=0,width=0
    for(const id of ids){
      weight+=dye[id];length+=rootLength(groom,id);width+=guideWidth(groom,id)
    }
    lock.fullness=groom.strandDetail?(groom.tipFullness??0)*.01:0
    const coverage=.75+.0025*(groom.coverage??100)
    lock.width=coverage*clamp(.82+.22*width/ids.length+.0009*(groom.width-100),.70,1.34)
    const id=ids[0],base=pigment(weight/ids.length,1,10,id,0).clone()
    for(let j=0;j<rows;j++){
      const t=j/(rows-1),q=i*N+(j>>1)
      const arc=j%2 ? .5*(rest.arcLengths[q]+rest.arcLengths[q+1]) : rest.arcLengths[q]
      const gain=(1-.0045*groom.roots*(1-smoothstep(t,0,.16)))*(1+.004*groom.tips*t)
      // Represent overlap of painted roots with the lighter lengths beneath.
      // Offset the feather across each lock to avoid a band around the crown.
      const span=length/ids.length
      for(let m=0;m<sides;m++){
        const shift=span*(.08+.22*lock.seed+ring[m][0]*.35)
        const c=pigment(weight/ids.length,t,arc+shift,id,span)
        if(span&&groom.strandDetail)c.lerp(base,.16+.18*smoothstep(arc,0,span*1.3)+.28*lock.low)
        color.setXYZ((i*rows+j)*sides+m,c.r*gain,c.g*gain,c.b*gain)
      }
    }
  }
  color.needsUpdate=true
}

function shape(g,locks,frame){
  const {centers:p,normals:x,binormals:y}=frame
  const {position,normal,guide}=g.attributes
  const u=new T.Vector3(),v=new T.Vector3(),mid=new T.Vector3(),tangent=new T.Vector3()
  const outward=new T.Vector3(),rail=new T.Vector3()
  for(let i=0;i<locks.length;i++){
    const {widths,width,fullness,endShift}=locks[i]
    const base=i*stride
    for(let j=0;j<rows;j++){
      const k=j>>1,q=base+k*3,a=max(base,q-3),b=min(base+stride-3,q+6)
      let w=widths[k*2],d=widths[k*2+1]
      if(j%2){
        for(let r=0;r<3;r++){
          mid.setComponent(r,.5625*(p[q+r]+p[q+r+3])-.0625*(p[a+r]+p[b+r]))
          u.setComponent(r,x[q+r]+x[q+r+3])
          v.setComponent(r,y[q+r]+y[q+r+3])
        }
        u.normalize();v.normalize()
        w=.5*(w+widths[k*2+2]);d=.5*(d+widths[k*2+3])
      }else{
        mid.fromArray(p,q);u.fromArray(x,q);v.fromArray(y,q)
      }
      const size=width*(1.+.32*fullness*smoothstep(j/(rows-1),.7,1.))
      w*=size;d*=size
      tangent.crossVectors(u,v)
      // Stagger converging tips within the breadth of the lock instead
      // of a row of identical spikes on a level cut or at a tight tie.
      const taper=smoothstep(j/(rows-1),.82,1.)
      mid.addScaledVector(tangent,endShift*taper*min(.021,1.8*widths[2*(end-6)]))
      tangent.multiplyScalar(min(.008,w*.75)*(1.-smoothstep(j,0,5)))
      // The long axis of a broad lock lies close to the scalp at the
      // crown. A transported frame can roll a whole side rail up into
      // a spike when the groom changes direction just after the root.
      outward.set(mid.x,mid.y-scalpOrigin[1],mid.z-scalpOrigin[2]).normalize()
      const flatten=.89*smoothstep(mid.y-scalpOrigin[1],.046,.106)
      rail.copy(u).addScaledVector(outward,-flatten*u.dot(outward))
      for(let m=0;m<sides;m++){
        const index=(i*rows+j)*sides+m,[c,s]=ring[m]
        const r=c*w,l=s*d,tip=c*c-.55
        position.setXYZ(index,mid.x+rail.x*r+v.x*l+tangent.x*tip,mid.y+rail.y*r+v.y*l+tangent.y*tip,mid.z+rail.z*r+v.z*l+tangent.z*tip)
        const inv=1/Math.hypot(c*d,s*w),wx=c*d*inv,wy=s*w*inv
        normal.setXYZ(index,u.x*wx+v.x*wy,u.y*wx+v.y*wy,u.z*wx+v.z*wy)
        guide.setXYZ(index,mid.x,mid.y,mid.z)
      }
    }
  }
  position.needsUpdate=normal.needsUpdate=guide.needsUpdate=true
}

export function illustratedLocks(base,styled,view){
  const {locks,rest}=bundles(base,styled,view.fibers)
  const g=geometry(locks)
  const {mesh,update,dispose}=illustratedMesh(g,view.mesh.material.uniforms.skinRadius)
  const pose=illustratedMotion(view,locks,rest)
  let previous=[],restore
  function prepare(studio,look){
    const {root,hybrid,source,mode}=studio
    if(!root.visible||!view.mesh.visible&&!hybrid?.mesh.visible||view.guides.visible||source?.visible||mode==='Locks')return
    if(!look.groom)return
    update(look)
    const s=look.groom
    const key=[look.hairColor,s.accent,s.strandDetail,s.rootColor,s.rootLength,s.rootFeather,
      s.width,s.coverage,s.roots,s.tips,s.tipFullness,s.guideWidths,s.rootOffsets,s.edits,s.edits?.length]
    const dirty=!previous.length||key.some((x,i)=>x!==previous[i])
    if(dirty){colorize(g,locks,rest,look);previous=key}
    const active=hybrid?.mesh.visible?hybrid:null
    const frame=pose(studio,active,dirty)
    if(frame)shape(g,locks,frame)
    const draw=active?.mesh??view.mesh
    draw.visible=false
    root.add(mesh)
    mesh.updateMatrixWorld(true)
    return restore=()=>{draw.visible=true;mesh.removeFromParent();restore=null}
  }
  return {prepare,locks,mesh,dispose(){restore?.();g.dispose();dispose()}}
}
