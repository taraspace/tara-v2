// Horizontal slices through bent legs include the knees. If used as the hip
// circumference they turn a short pattern into a knee-length one. Instead,
// measure each warp in the neutral cut and lay it over the lap by arc length.
import {Vector3,CatmullRomCurve3} from 'three'

const clamp=t=>Math.max(0,Math.min(1,t))
const smooth=t=>clamp(t)**2*(3-2*clamp(t))
const mix=(a,b,t)=>a+(b-a)*t
const point=(p,k)=>new Vector3().fromArray(p,k*3)

export function seatPleats(mesh,body,frame,{width,rows,waist,at,size,depth,heights,panels}){
  const bones=['r','l'].map(s=>['thigh','calf'].map(name=>3*body.jointNames.indexOf(name+'_'+s)))
  const j=frame.joints
  const [r,l]=bones.map(([i])=>new Vector3().fromArray(j,i))
  const hip=l.lerp(r,.5)
  // Fan the lower part of the cut toward the knee centres. The waist
  // stays in its own frame while the lap shifts with the angled thighs.
  const lean=bones.reduce((sum,[i,k])=>sum+(j[k]-j[i])/Math.max(.15,j[k+2]-j[i+2]),0)*.5
  const p=mesh.positions,neutral=p.slice()
  const waistEdge=at(waist,1,0)
  const span=Math.max(.85*size,Math.abs(waistEdge.x-hip.x)/.127)
  for(let index=0;index<mesh.groups.length;index++){
    const back=panels[index].placement==='back',base=index*width*rows
    for(let i=0;i<width;i++){
      const col=base+i
      const edge=at(waist,i/(width-1),Number(back))
      const angle=Math.PI*(i/(width-1)-.5)
      const x=Math.sin(angle),f=Math.cos(angle),side=smooth((Math.abs(x)-.61)/.39)
      const start=new Vector3(edge.x,waist,edge.z)
      const guide=(width,height,length)=>{
        const shift=lean*smooth(length/.20)
        return new Vector3(hip.x+x*width*span+shift*length*size,hip.y+height*size,hip.z+length*size)
      }
      const seam=guide(.207,-.075,.205)
      const path=back?[start,
        guide(.164,.064,-.113*f+.017),
        guide(.195,-.028,-.121*f+.058),
        guide(.207,-.107,-.088*f+.114).lerp(seam,side*.38),
        guide(.224,-.115,.085).lerp(guide(.228,-.135,.315),1-f)
      ]:[start,
        guide(.160,.119,.142-.104*(1-f)),
        guide(.190,.115-.103*side,.224-.131*(1-f)),
        guide(.197,.066-.142*side,.304-.099*(1-f)).lerp(seam,side*.5),
        guide(.188,.035-.038*f**10-.163*side,.467-.15*(1-f))]
      const curve=new CatmullRomCurve3(path)
      curve.arcLengthDivisions=64
      const end=curve.getLength()
      const normal=new Vector3(x,back?0:f,back?-f:0)
      let distance=0
      for(let row=0;row<rows;row++){
        const id=col+row*width
        const v=point(neutral,id)
        if(row)distance+=v.distanceTo(point(neutral,id-width))
        const pos=curve.getPointAt(Math.min(1,distance/end))
        if(distance>end)pos.y-=distance-end
        const weight=mesh.grain[3*id+2]
        pos.addScaledVector(normal,(heights[i%5]-.4)*depth*.55*weight)
        pos.toArray(p,3*id)
      }
    }
  }
  // The guide has a five-degree falling thigh. Seat it in the actual
  // initial pose before body contact, even if playback began mid-lift.
  mesh.lap={bones,hip,lean,neutral,reference:[-.09,-.09],size,span}
  followLap(mesh,frame,p)
  mesh.lap.reference=thighAngles(bones,j)
}

function thighAngles(bones,j){
  return bones.map(([a,b])=>Math.atan2(j[b+1]-j[a+1],j[b+2]-j[a+2]))
}

export function followLap(mesh,frame,out){
  const {bones,hip,lean,reference}=mesh.lap
  const [right,left]=thighAngles(bones,frame.joints).map((v,i)=>v-reference[i])
  for(let i=0;i<out.length;i+=3){
    const z=out[i+2]-hip.z,y=out[i+1]-hip.y-.086
    const side=smooth(.5+(out[i]-hip.x-z*lean)/.205)
    const angle=mix(right,left,side)*smooth((z-.06)/.17)
    if(!angle)continue
    const c=Math.cos(angle),s=Math.sin(angle)
    out[i+1]=hip.y+.086+c*y+s*z
    out[i+2]=hip.z+c*z-s*y
  }
}

// Project the initial wrap onto the measured cut. This runs once when a
// cut is made, before NeDO receives its initial conditions. Shared seams
// keep distinct UVs but must always have identical spatial coordinates.
export function constrainLap(mesh,tree){
  const p=mesh.positions,r=mesh.lap.neutral,ids=mesh.indices
  const edges=[],fixed=new Set(mesh.pins),seen=new Set()
  for(let k=0;k<ids.length;k+=3)for(let d=0;d<3;d++){
    const i=ids[k+d],j=ids[k+(d+1)%3]
    const key=Math.min(i,j)*65536+Math.max(i,j)
    if(seen.has(key)||fixed.has(i)&&fixed.has(j))continue
    seen.add(key)
    const a=i*3,b=j*3,len=Math.hypot(r[a]-r[b],r[a+1]-r[b+1],r[a+2]-r[b+2])
    edges.push([a,b,len,fixed.has(i)?0:fixed.has(j)?1:.5])
  }
  const seams=mesh.seams.filter(([,,s])=>s.strength!==0)
  const {hip,size,span,lean,reference}=mesh.lap
  const lap=[]
  for(let k=0;k<p.length;k+=3){
    // Unloaded pleat ridges settle toward the lap. A slight centre sag
    // between the two supports keeps the hem from hovering above them.
    const z=(p[k+2]-hip.z)/size,across=p[k]-hip.x-z*size*lean,x=Math.abs(across)/span
    const weight=smooth((z-.19)/.165)*smooth((.146-x)/.046)
    if(!weight)continue
    const top=.095-.245*(z-.19)-.020*smooth((.10-x)/.083)
    const side=smooth(.5+across/.205)
    const tilt=mix(reference[0],reference[1],side)+.09
    lap.push([k,hip.y+(top+Math.sin(tilt)*z)*size,weight])
  }
  for(let pass=0;pass<151;pass++){
    for(const [k,top,w] of lap)p[k+1]+=(top-p[k+1])*w*(p[k+1]>top?.35:.12)
    for(const [a,b,len,weight] of edges){
      const dx=p[b]-p[a],dy=p[b+1]-p[a+1],dz=p[b+2]-p[a+2]
      const length=Math.sqrt(dx*dx+dy*dy+dz*dz)
      if(length<.00001)continue
      const delta=(length-len)/length*(length<len?.48:.97)
      const x=delta*weight,y=delta*(1-weight)
      p[a]+=dx*x;p[a+1]+=dy*x;p[a+2]+=dz*x
      p[b]-=dx*y;p[b+1]-=dy*y;p[b+2]-=dz*y
    }
    if(pass%25===0)for(let k=0;k<p.length;k+=3){
      if(!tree.closest(p[k],p[k+1],p[k+2],.022,null))continue
      const push=.005-tree.dx*tree.nx-tree.dy*tree.ny-tree.dz*tree.nz
      if(push<=0)continue
      p[k]+=push*tree.nx;p[k+1]+=push*tree.ny;p[k+2]+=push*tree.nz
    }
    for(const [a,b] of seams)for(let i=0;i<3;i++)p[3*a+i]=p[3*b+i]=(p[3*a+i]+p[3*b+i])*.5
  }
}

// Project the moving panel itself as well as the render-only midpoints.
// The latter alone cannot protect a whole triangle when a knee rises.
export function clearLap(p,tree,pinned){
  for(let k=0;k<p.length;k+=3){
    if(pinned[k/3])continue
    for(let n=0;n<3;n++){
      if(!tree.closest(p[k],p[k+1],p[k+2],.027,null))break
      const push=.0055-tree.dx*tree.nx-tree.dy*tree.ny-tree.dz*tree.nz
      if(push<=.00001)break
      p[k]+=push*tree.nx;p[k+1]+=push*tree.ny;p[k+2]+=push*tree.nz
    }
  }
}
