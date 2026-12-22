import {cell,origin,size} from '../contact.js'
import {packSupport} from './support.js'

const {abs,ceil,floor,max,min,round,sqrt,fround}=Math
const [W,H,D]=size,plane=W*H,volume=plane*D,unit=.0005
const [ox,oy,oz]=origin
const identity=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]

// Positions and indices are routinely reused in place or copied across
// workers. Compare the actual topology against our own snapshot.
function sameTopology(previous,index){
  if(!previous||previous.length!==index.length)return false
  for(let i=0;i<index.length;i++)if(previous[i]!==index[i])return false
  return true
}

// The lock solver probes a small subset of the full contact texture. Keep
// the dressed torso's two depth surfaces but evaluate the signed band only
// at requested voxels. Working arrays belong to one animation stream.
export function createLockField(){
  const near=new Float32Array(plane),far=new Float32Array(plane)
  const lastNear=new Float32Array(plane),lastFar=new Float32Array(plane)
  const column=new Float32Array(volume),raw=new Float32Array(volume)
  const flags=new Uint8Array(volume),data=new Uint8Array(volume)
  // One material sample per winning depth, [layer + 1, dx, dy, dz].
  // The two planes share the same layout as near and far. A zero owner
  // means newly visible geometry has no corresponding previous surface.
  const history=[],flow=new Float32Array(plane*8)
  let v=new Float32Array(0),clip=new Uint8Array(0),initialized=false

  function record(k,owner,previous,a,b,c,u,t){
    const h=k*4
    flow[h]=owner
    if(!owner)return
    // Reuse this raster hit's barycentric coordinates on the old triangle.
    // Subtracting depth maps would miss sliding on an unchanged flat chest.
    for(let d=1;d<=3;d++,a++,b++,c++){
      const start=v[a]-previous[a]
      const delta=a===b?start:start+u*(v[b]-previous[b]-start)+t*(v[c]-previous[c]-start)
      flow[h+d]=abs(delta)<.0001?0:delta*cell
    }
  }

  function raster({positions:p,index,anchor,id},e,layer,sameLayout){
    const old=history[layer]
    const matches=old&&(sameLayout||layer===0)&&old.id===id&&
      old.positions.length===p.length&&sameTopology(old.index,index)
    const owner=matches?layer+1:0,previous=old?.positions
    if(v.length<p.length){
      v=new Float32Array(p.length)
      clip=new Uint8Array(p.length/3)
    }
    // Refit from the live positions every key. The topology alone cannot
    // predict which moving sleeves will enter the portrait-space field.
    for(let i=0,l=0;i<p.length;i+=3,l++){
      const x=p[i],y=p[i+1],z=p[i+2]
      v[i]=(x*e[0]+y*e[4]+z*e[8]+e[12]-ox)/cell
      v[i+1]=(x*e[1]+y*e[5]+z*e[9]+e[13]-oy)/cell
      v[i+2]=(x*e[2]+y*e[6]+z*e[10]+e[14]-oz)/cell
      const u=v[i],w=v[i+1],head=anchor&&anchor[i+1]>1.49
      clip[l]=(head?16:0)|(u<0?1:u>W-1?2:0)|(w<0?4:w>H-1?8:0)
      // A seam can be smaller than a cell and miss every triangle sample.
      const col=round(u),row=round(w)
      if(head||col<0||col>=W||row<0||row>=H)continue
      const k=col+row*W
      if(v[i+2]<=near[k]){
        near[k]=v[i+2]
        record(k,owner,previous,i,i,i,0,0)
      }
      if(v[i+2]>=far[k]){
        far[k]=v[i+2]
        record(k+plane,owner,previous,i,i,i,0,0)
      }
    }
    for(let i=0;i<index.length;i+=3){
      const ia=index[i],ib=index[i+1],ic=index[i+2]
      if(clip[ia]&clip[ib]&clip[ic])continue
      const a=3*ia,b=3*ib,c=3*ic
      const x=v[a],y=v[a+1],z=v[a+2],bx=v[b],by=v[b+1],cx=v[c],cy=v[c+1]
      const j0=max(0,ceil(min(y,by,cy))),j1=min(H-1,floor(max(y,by,cy)))
      if(j1<j0)continue
      const k0=max(0,ceil(min(x,bx,cx))),k1=min(W-1,floor(max(x,bx,cx)))
      if(k1<k0)continue
      const dx=bx-x,dy=by-y,ex=cx-x,ey=cy-y,det=dx*ey-ex*dy
      if(abs(det)<1e-10)continue
      const dz=v[b+2]-z,ez=v[c+2]-z
      for(let j=j0;j<=j1;j++)for(let k=k0;k<=k1;k++){
        const u=((k-x)*ey-(j-y)*ex)/det,t=(dx*(j-y)-dy*(k-x))/det
        if(u<0||t<0||u+t>1)continue
        const r=z+u*dz+t*ez,id=j*W+k
        if(r<=near[id]){
          near[id]=r
          record(id,owner,previous,a,b,c,u,t)
        }
        if(r>=far[id]){
          far[id]=r
          record(id+plane,owner,previous,a,b,c,u,t)
        }
      }
    }
    const current=matches?old:{id,index:index.slice(),positions:new Float32Array(p.length)}
    current.positions.set(v.subarray(0,p.length))
    history[layer]=current
  }

  function moving(){
    for(let i=0;i<flow.length;i+=4){
      if(flow[i]&&(flow[i+1]||flow[i+2]||flow[i+3]))return true
    }
    return false
  }

  // A projected lock center can be just beyond the XY silhouette. Find the
  // nearest occupied column there, without jumping through to a hidden layer.
  function materialAt(x,y,z){
    const cx=round(x),cy=round(y)
    let k=cx+cy*W
    // A raised seam can be closer than the underlying torso even when the
    // projected point is over a nonempty body column. Normal contacts inside
    // the 15 mm band take the direct path.
    if(max(near[k]-z,z-far[k])>2.5){
      let best=Infinity
      for(let j=max(0,cy-3);j<=min(H-1,cy+3);j++)for(let i=max(0,cx-3);i<=min(W-1,cx+3);i++){
        const at=i+j*W,dz=max(0,near[at]-z,z-far[at])
        const dist=(x-i)**2+(y-j)**2+dz*dz
        if(dist<best){best=dist;k=at}
      }
    }
    if(near[k]-z>10||z-far[k]>10)return -1
    return z-near[k]<=far[k]-z?k:k+plane
  }

  // Full material displacement over one field update, in head-local metres.
  // The solver removes normal motion and distributes friction over substeps.
  // Never interpolate between different garments or opposite sides of a fold.
  function motion(x,y,z,out,offset=0){
    out[offset]=out[offset+1]=out[offset+2]=0
    const a=(x-ox)/cell,b=(y-oy)/cell,c=(z-oz)/cell
    if(y>1.53||a<1||a>=W-2||b<1||b>=H-2||c<1||c>=D-2)return false
    const key=materialAt(a,b,c)
    if(key<0)return false
    const owner=flow[key*4]
    if(!owner)return false
    const side=key>=plane?plane:0,depths=side?far:near,depth=depths[key-side]
    const i=floor(a),j=floor(b),u=a-i,t=b-j
    let dx=0,dy=0,dz=0,total=0
    for(let n=0;n<4;n++){
      const k=i+(n&1)+(j+(n>>1))*W,h=4*(k+side)
      if(flow[h]!==owner||abs(depths[k]-depth)>4)continue
      const w=(n&1?u:1-u)*(n&2?t:1-t)
      dx+=flow[h+1]*w;dy+=flow[h+2]*w;dz+=flow[h+3]*w
      total+=w
    }
    if(total>0){
      out[offset]=dx/total;out[offset+1]=dy/total;out[offset+2]=dz/total
    }else{
      out[offset]=flow[key*4+1];out[offset+1]=flow[key*4+2];out[offset+2]=flow[key*4+3]
    }
    return owner===1?1:2
  }

  // Equivalent to contact.js's forward/backward sweeps. Same-sign samples
  // contribute their distance plus one cell per step. The first opposite
  // sign caps that direction at the interface (at least half a cell from
  // its neighbor), so cells farther along cannot affect this sample.
  function depth(j,k){
    return fround(max(-10,min(10,max(near[j]-k,k-far[j]))))
  }
  function alongY(i,j,k){
    if(flags[i]&1)return column[i]
    const d=depth(j,k),sign=d<0?-1:1
    let best=abs(d)
    for(let dir=-W;dir<=W;dir+=2*W){
      for(let a=j+dir,s=1;a>=0&&a<plane&&s-.5<best;a+=dir,s++){
        const n=depth(a,k)
        best=min(best,max(s-.5,s+sign*n))
        if((n<0)!==(d<0))break
      }
    }
    flags[i]|=1
    column[i]=sign*best
    return column[i]
  }
  function distance(i){
    if(flags[i]&2)return raw[i]
    const k=floor(i/plane),j=i-k*plane,x=j%W
    const d=alongY(i,j,k),sign=d<0?-1:1
    let best=abs(d)
    for(let dir=-1;dir<=1;dir+=2){
      const end=dir<0?x:W-1-x
      for(let s=1;s<=end&&s-.5<best;s++){
        const n=alongY(i+s*dir,j+s*dir,k)
        best=min(best,max(s-.5,s+sign*n))
        if((n<0)!==(d<0))break
      }
    }
    flags[i]|=2
    raw[i]=sign*best
    return raw[i]
  }
  function sample(i){
    if(flags[i]&4)return
    const d=(distance(i)*6+distance(i-1)+distance(i+1)+distance(i-W)+distance(i+W)+distance(i-plane)+distance(i+plane))/12
    flags[i]|=4
    data[i]=round(128+d*cell/unit)
  }
  function prepare(l,r){
    sample(l);sample(l+1);sample(l+W);sample(l+W+1)
    sample(r);sample(r+1);sample(r+W);sample(r+W+1)
    flags[l]|=8
  }
  function gap(x,y,z){
    if(y>1.53)return .06
    const a=(x-ox)/cell,b=(y-oy)/cell,c=(z-oz)/cell
    if(a<1||a>=W-2||b<1||b>=H-2||c<1||c>=D-2)return .06
    const i=floor(a),j=floor(b),k=floor(c),u=a-i,v=b-j,w=c-k
    const l=i+j*W+k*plane,r=l+plane
    if(!(flags[l]&8))prepare(l,r)
    return unit*((1-w)*((1-v)*((1-u)*data[l]+u*data[l+1])+v*((1-u)*data[l+W]+u*data[l+W+1]))+
      w*((1-v)*((1-u)*data[r]+u*data[r+1])+v*((1-u)*data[r+W]+u*data[r+W+1]))-128)
  }
  function project(p,i,margin=.006,h=.004){
    let moved=false
    for(let pass=0;pass<4;pass++){
      const x=p[i],y=p[i+1],z=p[i+2],d=gap(x,y,z)
      if(d>=margin-.0001)break
      const dx=gap(x+h,y,z)-gap(x-h,y,z),dy=gap(x,y+h,z)-gap(x,y-h,z),dz=gap(x,y,z+h)-gap(x,y,z-h)
      const norm=sqrt(dx*dx+dy*dy+dz*dz)
      if(norm<1e-7){p[i+1]+=.012;moved=true;continue}
      const scale=min(.022,(margin-d)*min(1.4,2*h/norm))/norm
      p[i]+=dx*scale;p[i+1]+=dy*scale;p[i+2]+=dz*scale
      moved=true
    }
    return moved
  }
  // Each sweep can reach at most 10 cells and the filter and interpolation
  // each read one neighbor. Keep cached distances above/below changed rows,
  // including all voxels if the only movement is outside the field.
  function invalidate(){
    let first=0,last=plane-1
    while(first<plane&&near[first]===lastNear[first]&&far[first]===lastFar[first])first++
    if(initialized&&first===plane)return false
    initialized=true
    while(last>first&&near[last]===lastNear[last]&&far[last]===lastFar[last])last--
    lastNear.set(near);lastFar.set(far)
    const lo=max(0,floor(first/W)-12)*W,hi=min(H,floor(last/W)+13)*W
    for(let i=0;i<volume;i+=plane)flags.fill(0,i+lo,i+hi)
    return true
  }
  // A fresh identity lets sleeping locks check for changed support.
  // Callers consume one field synchronously before advancing to the next.
  const support=(target,offset)=>packSupport(near,far,target,offset)
  function update(surfaces,inverse){
    near.fill(Infinity);far.fill(-Infinity)
    flow.fill(0)
    const sameLayout=history.length===surfaces.length
    for(let i=0;i<surfaces.length;i++)raster(surfaces[i],inverse?.elements??identity,i,sameLayout)
    history.length=surfaces.length
    return {gap,project,support,motion,moving:moving(),unchanged:!invalidate()}
  }
  // Body is always slot 0. Adding or removing a garment invalidates cloth
  // correspondence. A changed index buffer, vertex count or optional surface
  // ID invalidates that slot. For seeks or same-topology outfit swaps reset,
  // then prime with the preceding pose to reproduce continuous playback.
  update.reset=()=>{
    history.length=0
    initialized=false
    flags.fill(0)
    flow.fill(0)
  }
  return update
}
