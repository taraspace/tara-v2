// A certificate that a moving sample is still clear of the same surface.
// If the closest point is d metres away, moving the sample by less than
// d - clearance cannot create contact. Invalidate all certificates if the
// skin changes, including when a pose solver reuses its position buffer.
export function surfaceClearance(count){
  let skin,indices
  const center=new Float32Array(count*3)
  const radius2=new Float32Array(count).fill(-1)
  const resolved=new Float32Array(count*3)
  function begin(tree){
    const a=tree.positions
    if(indices===tree.triangles&&a.length===skin?.length){
      let i=0
      while(i<a.length&&a[i]===skin[i])i++
      if(i===a.length)return
    }
    if(skin?.length!==a.length)skin=a.slice()
    else skin.set(a)
    indices=tree.triangles
    radius2.fill(-1)
  }
  function project(tree,p,i,gap){
    const k=3*i,x=p[k],y=p[k+1],z=p[k+2]
    const dx=x-center[k],dy=y-center[k+1],dz=z-center[k+2]
    const d2=dx*dx+dy*dy+dz*dz
    if(d2<=radius2[i]){
      if(!d2){
        p[k]=resolved[k];p[k+1]=resolved[k+1];p[k+2]=resolved[k+2]
      }
      return
    }
    center[k]=x;center[k+1]=y;center[k+2]=z
    let distance=.032
    if(tree.closest(x,y,z,distance,null)){
      distance=tree.dx*tree.nx+tree.dy*tree.ny+tree.dz*tree.nz
      if(distance<gap){
        const d=gap-distance
        p[k]+=tree.nx*d;p[k+1]+=tree.ny*d;p[k+2]+=tree.nz*d
      }
    }
    // Leave headroom at cell boundaries where adjacent normals differ.
    const r=Math.max(0,distance-gap-.002)
    radius2[i]=r*r
    resolved[k]=p[k];resolved[k+1]=p[k+1];resolved[k+2]=p[k+2]
  }
  return {begin,project}
}
