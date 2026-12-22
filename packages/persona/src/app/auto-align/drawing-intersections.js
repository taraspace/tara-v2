import {Ray,Vector3} from 'three'

// Posed digits can cross even when every triangle on the bind mesh
// retains its orientation. Sweep triangle bounds along x, then test
// segments in both directions for non-neighbouring faces in the selected region.
export function crossedFaces(body,p,include){
  const faces=[],{triangles:t,anchor}=body
  for(let i=0;i<t.length;i+=3){
    const a=3*t[i],b=3*t[i+1],c=3*t[i+2]
    if(!include(anchor,a))continue
    faces.push({
      a,b,c,
      x0:Math.min(p[a],p[b],p[c]),x1:Math.max(p[a],p[b],p[c]),
      y0:Math.min(p[a+1],p[b+1],p[c+1]),y1:Math.max(p[a+1],p[b+1],p[c+1]),
      z0:Math.min(p[a+2],p[b+2],p[c+2]),z1:Math.max(p[a+2],p[b+2],p[c+2])
    })
  }
  faces.sort((a,b)=>a.x0-b.x0)
  const ray=new Ray(),hit=new Vector3()
  const a=new Vector3(),b=new Vector3(),c=new Vector3()
  function segment(u,v){
    ray.origin.fromArray(p,u)
    ray.direction.fromArray(p,v).sub(ray.origin)
    return ray.intersectTriangle(a,b,c,false,hit)&&
      hit.distanceToSquared(ray.origin)<ray.direction.lengthSq()
  }
  function intersects(s,t){
    a.fromArray(p,t.a);b.fromArray(p,t.b);c.fromArray(p,t.c)
    return segment(s.a,s.b)||segment(s.b,s.c)||segment(s.c,s.a)
  }
  const contains=(s,k)=>s.a===k||s.b===k||s.c===k
  for(let i=0;i<faces.length;i++){
    const s=faces[i]
    for(let j=i+1;j<faces.length&&faces[j].x0<s.x1;j++){
      const t=faces[j]
      if(s.y0>=t.y1||s.y1<=t.y0||s.z0>=t.z1||s.z1<=t.z0)continue
      if(contains(s,t.a)||contains(s,t.b)||contains(s,t.c))continue
      if(intersects(s,t)||intersects(t,s))return true
    }
  }
  return false
}

export function crossedFingers(body,p){
  return crossedFaces(body,p,(anchor,a)=>Math.abs(anchor[a])>=.32&&anchor[a+1]>=.8)
}
