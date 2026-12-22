import {Box3,Ray,Triangle,Vector3} from 'three'

// The two digit surfaces have identical axes throughout the search. A
// translation-only AABB tree avoids transforming triangles or rebuilding
// an oriented tree every time the artist adjusts a gap.
export function gapPatch(vertices,indices){
  if(!indices.length)return null
  const points=vertices.map(()=>new Vector3())
  const faces=[]
  for(let i=0;i<indices.length;i+=3){
    faces.push(new Triangle(points[indices[i]],points[indices[i+1]],points[indices[i+2]]))
  }
  let root
  function build(faces){
    const box=new Box3()
    if(faces.length===1)return {face:faces[0],count:1,box}
    const mid=new Vector3()
    for(const face of faces)box.expandByPoint(face.getMidpoint(mid))
    const {x,y,z}=box.getSize(mid)
    const k=x>y&&x>z?'x':y>z?'y':'z'
    const sum=f=>f.a[k]+f.b[k]+f.c[k]
    faces.sort((a,b)=>sum(a)-sum(b))
    const n=faces.length>>1
    return {count:faces.length,box,left:build(faces.slice(0,n)),right:build(faces.slice(n))}
  }
  function fit({face,box,left,right}){
    if(face)return box.makeEmpty().expandByPoint(face.a).expandByPoint(face.b).expandByPoint(face.c)
    return box.copy(fit(left)).union(fit(right))
  }
  return positions=>{
    for(let i=0;i<vertices.length;i++)points[i].fromArray(positions,vertices[i])
    root??=build(faces)
    fit(root)
    return root
  }
}

const shift=new Vector3(),moved=new Triangle()
const u=new Vector3(),v=new Vector3(),r=new Vector3(),near=new Vector3(),ray=new Ray()
function bound(a,b){
  const x=Math.max(0,a.min.x-b.max.x-shift.x,b.min.x+shift.x-a.max.x)
  const y=Math.max(0,a.min.y-b.max.y-shift.y,b.min.y+shift.y-a.max.y)
  const z=Math.max(0,a.min.z-b.max.z-shift.z,b.min.z+shift.z-a.max.z)
  return x*x+y*y+z*z
}

function accept(out,dx,dy,dz){
  const sq=dx*dx+dy*dy+dz*dz
  if(sq<out.sq){
    out.sq=sq
    out.slope=dx*out.axis.x+dy*out.axis.y+dz*out.axis.z
  }
}

// A closest pair lies at a projected vertex, at two edge interiors or at
// a piercing edge. Test both directions, retaining the signed derivative.
function edge(a,b,tri,sign,out,cross){
  r.subVectors(tri.closestPointToPoint(a,near),a)
  accept(out,sign*r.x,sign*r.y,sign*r.z)
  u.subVectors(b,a)
  if(cross&&ray.set(a,u).intersectTriangle(tri.a,tri.b,tri.c,false,near)&&
    a.distanceToSquared(near)<=u.lengthSq())out.sq=0
  if(sign<0||!out.sq)return
  segment(a,tri.a,tri.b,out)
  segment(a,tri.b,tri.c,out)
  segment(a,tri.c,tri.a,out)
}

function segment(a,b,c,out){
  v.subVectors(c,b)
  r.subVectors(b,a)
  const A=u.lengthSq(),B=u.dot(v),C=v.lengthSq(),D=u.dot(r),E=v.dot(r)
  const det=A*C-B*B,s=C*D-B*E,t=B*D-A*E
  if(det>1e-24&&s>0&&s<det&&t>0&&t<det){
    r.addScaledVector(v,t/det).addScaledVector(u,-s/det)
    accept(out,r.x,r.y,r.z)
  }
}

function visit(a,b,out){
  const lower=bound(a.box,b.box)
  if(lower>=out.sq)return
  if(a.face&&b.face){
    const left=a.face,right=moved.copy(b.face)
    right.a.add(shift);right.b.add(shift);right.c.add(shift)
    edge(left.a,left.b,right,1,out,!lower)
    edge(left.b,left.c,right,1,out,!lower)
    edge(left.c,left.a,right,1,out,!lower)
    edge(right.a,right.b,left,-1,out,!lower)
    edge(right.b,right.c,left,-1,out,!lower)
    edge(right.c,right.a,left,-1,out,!lower)
  }else if(a.count>=b.count){
    const first=bound(a.left.box,b.box)<bound(a.right.box,b.box)
    visit(first?a.left:a.right,b,out);visit(first?a.right:a.left,b,out)
  }else{
    const first=bound(a.box,b.left.box)<bound(a.box,b.right.box)
    visit(a,first?b.left:b.right,out);visit(a,first?b.right:b.left,out)
  }
}

export function skinGap(left,right,axis,step){
  shift.copy(axis).multiplyScalar(step)
  const out={axis,sq:Infinity,slope:0}
  visit(left,right,out)
  const distance=Math.sqrt(out.sq)
  return {distance,slope:distance?out.slope/distance:0}
}
