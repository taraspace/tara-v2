import {Matrix3,Matrix4,Quaternion,Vector3} from 'three'
import {beds} from './nails.js'
import {bedTriangles,bedHeight} from './nail-bed.js'
import {fingers} from './controls.js'

const registrations=new WeakMap()
const newFrame=()=>({origin:new Vector3(),x:new Vector3(),y:new Vector3(),z:new Vector3(),basis:new Matrix4()})

// Fit an affine chart to the canonical bed once. Each fitted or posed finger
// reuses the same weights, including when the nail's own width or length moves.
// Exclude the hooked end of the pad from the frame, but keep it for contact.
export function fingerBeds(body){
  if(registrations.has(body))return registrations.get(body)
  const {jointNames,jointIds,offsets,jointRotation,jointBase,anchor,nailMask}=body
  const maps=new Map()
  for(const side of ['left','right'])for(const id of fingers){
    const sign=side==='left'?1:-1,name=id+'_03'
    const jointName=name+(sign===1?'_l':'_r'),joint=jointNames.indexOf(jointName)
    if(joint<0)continue
    maps.set(joint,{side,id,sign,joint,jointName,jointRotation,bed:beds[name],indices:[],mask:[],samples:[]})
  }
  const v=new Vector3()
  for(let i=0;i<nailMask.length;i++)maps.get(jointIds[offsets[i]])?.indices.push(i)
  for(const [joint,map] of maps){
    const center=new Vector3().fromArray(jointBase,3*joint).multiplyScalar(.01)
    const inv=new Quaternion().fromArray(jointRotation,4*joint).conjugate()
    const [lo,hi,x,r]=map.bed
    const gram=new Matrix3().set(0,0,0,0,0,0,0,0,0)
    for(const i of map.indices){
      if(!nailMask[i])continue
      map.mask.push(i)
      v.fromArray(anchor,i*3).sub(center).applyQuaternion(inv).multiplyScalar(1000*map.sign)
      // Across × forward must point dorsally on both hands.
      const u=-map.sign*(v.z-x)/r,t=(v.x-lo)/(hi-lo)
      if(Math.abs(u)>.91||t<.01||t>.83||nailMask[i]<.24)continue
      const weights=new Vector3(1,u,t)
      map.samples.push({k:i*3,weights})
      for(let a=0;a<3;a++)for(let b=0;b<3;b++)
        gram.elements[3*a+b]+=weights.getComponent(a)*weights.getComponent(b)
    }
    if(gram.determinant()<1e-8)throw Error('Insufficient nail bed samples for '+map.jointName)
    gram.invert()
    for(const {weights} of map.samples)weights.applyMatrix3(gram)
  }
  const list=[...maps.values()]
  // Include the skin around the mask. A narrow or oblique bed can put
  // a side fold a triangle beyond the painted nail.
  const supports=list.map(map=>({mask:map.indices}))
  bedTriangles(body,supports)
  list.forEach((map,i)=>map.faces=supports[i].faces)
  registrations.set(body,list)
  return list
}

export function fingerFrame(map,p,frame){
  const {origin,x,y,z}=frame
  origin.set(0,0,0);x.set(0,0,0);y.set(0,0,0)
  for(const {k,weights:w} of map.samples){
    z.fromArray(p,k)
    origin.addScaledVector(z,w.x)
    x.addScaledVector(z,w.y)
    y.addScaledVector(z,w.z)
  }
  frame.radius=x.length()
  x.normalize()
  y.addScaledVector(x,-y.dot(x))
  y.normalize()
  z.crossVectors(x,y)
  if(frame.alignment)frame.basis.makeBasis(x,y,z).multiply(frame.alignment).extractBasis(x,y,z)
  return frame
}

// The contour needs many more contact samples than there are faces in a
// fingertip. Bucket the projected triangles, retaining exact barycentric
// intersection inside each cell (including overlaps with the pad below).
function bedSampler(faces,rest,{origin,x,y,z}){
  const cell=v=>Math.floor(v/.003)
  const cells=new Map(),points=new Map(),v=new Vector3()
  function point(i){
    if(!points.has(i)){
      v.fromArray(rest,3*i).sub(origin)
      points.set(i,[cell(v.dot(x)),cell(v.dot(y))])
    }
    return points.get(i)
  }
  for(let k=0;k<faces.length;k+=3){
    const a=faces[k],b=faces[k+1],c=faces[k+2]
    const [ax,ay]=point(a),[bx,by]=point(b),[cx,cy]=point(c)
    for(let i=Math.min(ax,bx,cx);i<=Math.max(ax,bx,cx);i++){
      for(let j=Math.min(ay,by,cy);j<=Math.max(ay,by,cy);j++){
        const key=i+','+j
        if(!cells.has(key))cells.set(key,[])
        cells.get(key).push(a,b,c)
      }
    }
  }
  for(const [key,tri] of cells)cells.set(key,bedHeight(tri,rest,origin,x,y,z))
  return (a,b)=>cells.get(cell(a)+','+cell(b))?.(a,b)??-Infinity
}

// Fit one straight axis through the fitted fingertip, including both side
// walls. The upper ridge alone can wander laterally as the pad rounds off.
// Using actual edge intersections keeps mesh sampling density out of the fit.
function growthAxis(faces,positions,{origin,x,y},height,span,radius){
  const cuts=[.04,.16,.28,.40,.52,.64,.76].map(t=>({b:span*t,lo:Infinity,hi:-Infinity}))
  const points=new Map(),v=new Vector3()
  function point(i){
    if(!points.has(i)){
      v.fromArray(positions,3*i).sub(origin).multiplyScalar(1000)
      points.set(i,{x:v.dot(x),y:v.dot(y)})
    }
    return points.get(i)
  }
  for(let j=0;j<faces.length;j++){
    const a=point(faces[j]),b=point(faces[j%3===2?j-2:j+1])
    if(a.y===b.y)continue
    for(const cut of cuts){
      const t=(cut.b-a.y)/(b.y-a.y)
      if(t<0||t>1)continue
      const u=a.x+t*(b.x-a.x)
      cut.lo=Math.min(cut.lo,u)
      cut.hi=Math.max(cut.hi,u)
    }
  }
  let n=0,sx=0,sy=0,sxy=0,syy=0
  for(const {lo,hi,b} of cuts){
    if(!(hi-lo>radius))continue
    const mid=(lo+hi)*.5
    // Aim between the center of the pad and its dorsal crest. The
    // latter helps keep the two shallow folds seated at the same height.
    const samples=[]
    let high=-Infinity
    for(let j=-10;j<=10;j++){
      const u=mid+j*(hi-lo)/22,h=height(u,b)
      if(!Number.isFinite(h))continue
      samples.push([u,h])
      high=Math.max(high,h)
    }
    let total=0,sum=0
    for(const [u,h] of samples){
      const w=Math.exp((h-high)/.45)
      sum+=u*w
      total+=w
    }
    const a=total?.55*mid+.45*sum/total:mid
    n++;sx+=a;sy+=b;sxy+=a*b;syy+=b*b
  }
  const det=n*syy-sy*sy
  const slope=det>1e-8?(n*sxy-sx*sy)/det:0
  return {offset:n?(sx-slope*sy)/n:0,angle:Math.atan(slope)}
}

export function fingerBedSurface(map,rest,rotations=map.jointRotation){
  const frame=newFrame()
  const {origin,x,y,z,radius}=fingerFrame(map,rest,frame)
  // The painted mask follows the finger well through articulation but can
  // roll off its center as proportions change. Register the tracking frame
  // against the terminal bone on this particular fitted hand. Retain that
  // correction on the plate, never on the shared rig.
  const q=new Quaternion().fromArray(rotations,4*map.joint).normalize()
  const terminal=new Matrix4().makeBasis(
    new Vector3(0,0,-1).applyQuaternion(q),
    new Vector3(map.sign,0,0).applyQuaternion(q),
    new Vector3(0,-map.sign,0).applyQuaternion(q))
  frame.alignment=new Matrix4().makeBasis(x,y,z).transpose().multiply(terminal)
  terminal.extractBasis(x,y,z)
  if(!map.faces?.length)throw Error('Missing fingertip triangles for '+map.jointName)
  const height=bedSampler(map.faces,rest,frame)
  // All design dimensions are in millimetres. The added edge starts at
  // the actual tip of this finger, not at the end of the painted mask.
  const raw=(a,b)=>1000*height(.001*a,.001*b)
  const v=new Vector3()
  let tip=0
  for(const i of map.indices)
    tip=Math.max(tip,v.fromArray(rest,3*i).sub(origin).dot(y))
  const span=tip*1000,w=radius*1000
  const {angle,offset}=growthAxis(map.faces,rest,frame,raw,span,w)
  const c=Math.cos(angle),s=Math.sin(angle)
  const local=(a,b)=>[offset+c*a+s*b,c*b-s*a]
  const surface=(a,b)=>raw(...local(a,b))
  tip=0
  for(const i of map.indices){
    v.fromArray(rest,3*i).sub(origin)
    tip=Math.max(tip,1000*(s*v.dot(x)+c*v.dot(y))-offset*s)
  }
  return {frame,surface,local,radius:w,tip}
}
