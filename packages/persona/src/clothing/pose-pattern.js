import {Matrix4} from 'three'
import {covarianceRotation} from '../conform/alignment.js'

// The attachment track only moves pinned vertices. NeDO uses the first
// positions as its rest shape too, so an edge between a moved cuff and a
// sleeve in the fitting pose would stay stretched throughout the loop.
// Transport the welded surface once, before simulation, using as-rigid-as-
// possible deformation with hard pin constraints. All units are metres.
export function posePattern(rest,indices,pinned,targets,tacks=[]){
  const n=pinned.length,xyz=Float64Array.from(rest)
  const links=Array.from({length:n},()=>[])
  const seen=new Set(),sum=new Float64Array(n)
  function connect(i,j){
    const id=Math.min(i,j)*n+Math.max(i,j)
    if(i===j||seen.has(id))return
    seen.add(id)
    const x=rest[3*i]-rest[3*j],y=rest[3*i+1]-rest[3*j+1],z=rest[3*i+2]-rest[3*j+2]
    // Normalize for mesh density without letting tiny seam slivers dominate.
    const w=1/Math.max(.006**2,x*x+y*y+z*z)
    links[i].push({j,x,y,z,w})
    links[j].push({j:i,x:-x,y:-y,z:-z,w})
    sum[i]+=w;sum[j]+=w
  }

  for(let k=0;k<indices.length;k+=3)for(let h=0;h<3;h++)connect(indices[k+h],indices[k+(h+1)%3])
  // Transport an unpinned trim with its support into the first pose.
  // Keep the initial separation here. NeDO applies the target length.
  for(const [a,b] of tacks)connect(a,b)

  // Seed each connected piece with its nearest pin's translation. This
  // also moves long skirts with a distant waistband in a bounded solve.
  const queue=[],visited=Uint8Array.from(pinned)
  for(let i=0;i<n;i++)if(pinned[i]){
    queue.push(i)
    for(let d=3*i;d<3*i+3;d++)xyz[d]=targets[d]
  }
  for(let k=0;k<queue.length;k++){
    const i=queue[k]
    for(const {j} of links[i])if(!visited[j]){
      visited[j]=1
      queue.push(j)
      for(let d=0;d<3;d++)xyz[3*j+d]+=xyz[3*i+d]-rest[3*i+d]
    }
  }

  if(queue.length===0||queue.every(i=>pinned[i]))return xyz
  const rotations=Array.from({length:n},()=>new Matrix4())
  const rhs=new Float64Array(3*n)
  for(let pass=0;pass<=20;pass++){
    // First diffuse displacement. Then fit a local rotation at each
    // vertex to avoid shrinking bent sleeves into the arm.
    if(pass)for(const i of queue){
      let xx=0,xy=0,xz=0,yx=0,yy=0,yz=0,zx=0,zy=0,zz=0
      for(const {j,x,y,z,w} of links[i]){
        const a=w*(xyz[3*i]-xyz[3*j]),b=w*(xyz[3*i+1]-xyz[3*j+1]),c=w*(xyz[3*i+2]-xyz[3*j+2])
        xx+=x*a;xy+=x*b;xz+=x*c
        yx+=y*a;yy+=y*b;yz+=y*c
        zx+=z*a;zy+=z*b;zz+=z*c
      }
      rotations[i].makeRotationFromQuaternion(covarianceRotation([xx,xy,xz,yx,yy,yz,zx,zy,zz]))
    }
    // Average the endpoint rotations on each edge, then solve the
    // weighted Laplacian with bounded over-relaxation sweeps.
    rhs.fill(0)
    for(const i of queue)if(!pinned[i]){
      const a=rotations[i].elements
      for(const {j,x,y,z,w} of links[i]){
        const b=rotations[j].elements
        for(let d=0;d<3;d++)rhs[3*i+d]+=.5*w*((a[d]+b[d])*x+(a[d+4]+b[d+4])*y+(a[d+8]+b[d+8])*z)
      }
    }
    for(let sweep=0;sweep<(pass?10:100);sweep++){
      let change=0
      for(const i of queue)if(!pinned[i]){
        let x=rhs[3*i],y=rhs[3*i+1],z=rhs[3*i+2]
        for(const {j,w} of links[i]){
          x+=w*xyz[3*j];y+=w*xyz[3*j+1];z+=w*xyz[3*j+2]
        }
        const dx=x/sum[i]-xyz[3*i],dy=y/sum[i]-xyz[3*i+1],dz=z/sum[i]-xyz[3*i+2]
        xyz[3*i]+=1.65*dx;xyz[3*i+1]+=1.65*dy;xyz[3*i+2]+=1.65*dz
        change=Math.max(change,Math.abs(dx),Math.abs(dy),Math.abs(dz))
      }
      if(change<1e-6){
        if(!sweep)return xyz
        break
      }
    }
  }
  return xyz
}
