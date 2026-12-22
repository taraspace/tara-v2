import {N} from '../curves.js'

// RG encode the signed normal/binormal components of a filtered unit tangent.
// Blue records angular coherence, alpha records local ambient visibility.
// A legacy bake without this map still follows the tangent of its own lock.
export function neutralSheen(count){
  const data=new Uint8Array(count*N*4)
  for(let k=0;k<data.length;k+=4){
    data[k]=data[k+1]=128;data[k+2]=235;data[k+3]=128
  }
  return data
}

// Deposit a local orientation tensor T Tᵀ rather than a vector. Hairs running
// in opposite directions describe the same line of sheen. Perpendicular
// crossings should not pull each other's highlight sideways. Filtering in
// fitted space also avoids connecting opposite sides of a bend by guide ID.
export function bakeSheen(groups,frames,visibility){
  const {centers:p,tangents:t,normals:n,binormals:b}=frames
  if(!t||!groups.length)return neutralSheen(groups.length)
  const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity]
  for(let i=0;i<p.length;i+=3)for(let d=0;d<3;d++){
    lo[d]=Math.min(lo[d],p[i+d]);hi[d]=Math.max(hi[d],p[i+d])
  }
  // Trilinear splat + gather with a roughly 10 mm standard deviation.
  const span=hi.map((v,d)=>v-lo[d]),scale=1/Math.max(.018,Math.max(...span)/64)
  const [w,h,l]=span.map(x=>Math.ceil(x*scale)+2)
  const plane=w*h,field=new Float32Array(plane*l*8)
  const sample=new Float64Array(8),result=new Uint8Array(visibility.length)
  const distance=(i,j)=>Math.hypot(p[i]-p[j],p[i+1]-p[j+1],p[i+2]-p[j+2])
  for(let pass=0;pass<2;pass++)for(let s=0;s<p.length/3;s++){
    const i=s*3,k=s*4,j=s%N
    const x=(p[i]-lo[0])*scale,y=(p[i+1]-lo[1])*scale,z=(p[i+2]-lo[2])*scale
    const base=(x|0)+(y|0)*w+(z|0)*plane,u=x-(x|0),v=y-(y|0),f=z-(z|0)
    const a=t[i],c=t[i+1],d=t[i+2]
    if(pass===0){
      // Weight by represented path length to avoid concentrating the field
      // around short cuts and repeated stations. Limit very long chords.
      const length=(j?distance(i,i-3):0)+(j<N-1?distance(i,i+3):0)
      const mass=Math.max(.0001,Math.min(.05,length))*Math.sqrt(groups[s/N|0].length)
      sample[0]=mass*a*a;sample[1]=mass*a*c;sample[2]=mass*a*d
      sample[3]=mass*c*c;sample[4]=mass*c*d;sample[5]=mass*d*d
      sample[6]=mass
      sample[7]=mass*(visibility[k]+visibility[k+1]+visibility[k+2]+visibility[k+3])/4
    }else sample.fill(0)
    for(let corner=0;corner<8;corner++){
      const q=8*(base+(corner&1)+(corner&2?w:0)+(corner&4?plane:0))
      const weight=(corner&1?u:1-u)*(corner&2?v:1-v)*(corner&4?f:1-f)
      if(pass===0)for(let m=0;m<8;m++)field[q+m]+=weight*sample[m]
      else for(let m=0;m<8;m++)sample[m]+=weight*field[q+m]
    }
    if(pass===0)continue
    // One power iteration starting from this lock's own tangent is a
    // direction-weighted mean. Preserve its sign and the curl's local frame.
    const [xx,xy,xz,yy,yz,zz,mass,reach]=sample
    const tx=xx*a+xy*c+xz*d,ty=xy*a+yy*c+yz*d,tz=xz*a+yz*c+zz*d
    const inv=1/Math.max(1e-12,Math.hypot(tx,ty,tz))
    const normal=(tx*n[i]+ty*n[i+1]+tz*n[i+2])*inv
    const binormal=(tx*b[i]+ty*b[i+1]+tz*b[i+2])*inv
    // Bound the angular correction to 30 degrees, even near a crossing.
    const gain=127/Math.max(.5,Math.hypot(normal,binormal))
    result[k]=128+Math.round(gain*normal)
    result[k+1]=128+Math.round(gain*binormal)
    result[k+2]=Math.round(255*Math.min(1,Math.max(0,(a*tx+c*ty+d*tz)/mass)))
    result[k+3]=Math.round(reach/mass)
  }
  return result
}
