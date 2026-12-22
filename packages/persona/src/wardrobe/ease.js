import {min,max,mix} from './core.js'

// Bound the fabric allowance by other nearby body surfaces, particularly
// inner legs, arms held against the torso and the folds inside an elbow.
export function contactLimit(body){
  const ids=[]
  for(let i=0;i<body.anchor.length;i+=3)if(body.anchor[i+1]<1.49&&body.anchor[i+1]>.076&&(Math.abs(body.anchor[i])<.455||i%8===0))ids.push(i/3)
  const head=new Int32Array(128*128*128),next=new Int32Array(body.vertexCount)
  const space=new Float32Array(body.vertexCount),cells=new Int32Array(body.vertexCount)
  return function solve(m){
    const p=m.positions,n=m.normals
    space.fill(.055)
    for(let k=0;k<ids.length;k++){
      const i=ids[k],j=3*i
      const x=Math.floor(44*p[j])+64,y=Math.floor(44*p[j+1])+21,z=Math.floor(44*p[j+2])+64
      const hash=cells[i]=x+y*128+z*16384
      next[i]=head[hash];head[hash]=i+1
    }
    for(let k=0;k<ids.length;k++){
      const i=ids[k],a=3*i
      const x=p[a],y=p[a+1],z=p[a+2]
      const nx=n[a],ny=n[a+1],nz=n[a+2]
      for(let h=-1;h<=1;h++)for(let w=-1;w<=1;w++){
        const mid=cells[i]+h*16384+w*128
        for(let j=mid-1;j<=mid+1;j++)for(let q=head[j]-1;q>i;q=next[q]-1){
          const b=3*q,dx=p[b]-x,dy=p[b+1]-y,dz=p[b+2]-z
          const d2=dx*dx+dy*dy+dz*dz
          const toward=dx*nx+dy*ny+dz*nz
          if(d2>.00058||toward<-.0002)continue
          if(nx*n[b]+ny*n[b+1]+nz*n[b+2]>.18)continue
          const other=-(dx*n[b]+dy*n[b+1]+dz*n[b+2])
          if(other<-.0002)continue
          const gap=.5*(toward+other)
          const room=max(.00016,.32*gap+6*max(0,d2-gap*gap))
          space[i]=min(space[i],room);space[q]=min(space[q],room)
        }
      }
    }
    for(let k=0;k<ids.length;k++)head[cells[ids[k]]]=0
    // Carry the pressure one ring out to prevent pokes at the limit.
    const {offsets,neighbors}=body.topology
    for(const i of ids)if(space[i]<.028){
      const j=3*i
      for(let k=offsets[i];k<offsets[i+1];k+=2){
        const q=neighbors[k],b=3*q
        if(space[q]>space[i])space[q]=min(space[q],space[i]+.57*Math.sqrt((p[j]-p[b])**2+(p[j+1]-p[b+1])**2+(p[j+2]-p[b+2])**2))
      }
    }
    return (v,x,y,z,nx,ny,nz,amount)=>min(amount,mix(space[v.a],space[v.b],v.t))
  }
}

// Render normals are area-weighted. At a very acute crease a small face can
// point away from that average. Project the cloth offset into the intersection
// of its incident outward half-spaces, without touching the body's normals.
export function creaseNormals(body,outer){
  const {triangles:t,anchor:a}=body,indices=[]
  for(let k=0;k<t.length;k+=3){
    const i=t[k]*3,x=Math.abs(a[i]),y=a[i+1]
    if(outer?(y>1.186&&y<1.33&&x>.126&&x<.257):(y>.71&&y<.86&&x<.071))
      indices.push(i,t[k+1]*3,t[k+2]*3)
  }
  const n=new Float32Array(a.length),faces=new Float32Array(indices.length)
  return m=>{
    const p=m.positions
    n.set(m.normals)
    for(let k=0;k<indices.length;k+=3){
      const i=indices[k],j=indices[k+1],b=indices[k+2]
      const x=p[j]-p[i],y=p[j+1]-p[i+1],z=p[j+2]-p[i+2]
      const X=p[b]-p[i],Y=p[b+1]-p[i+1],Z=p[b+2]-p[i+2]
      const u=y*Z-z*Y,v=z*X-x*Z,w=x*Y-y*X,inv=1/(Math.sqrt(u*u+v*v+w*w)||1)
      faces[k]=u*inv;faces[k+1]=v*inv;faces[k+2]=w*inv
    }
    for(let pass=0;pass<12;pass++){
      let moved=false
      for(let k=0;k<indices.length;k+=3){
        const x=faces[k],y=faces[k+1],z=faces[k+2]
        for(let b=k;b<k+3;b++){
          const j=indices[b]
          const d=.107-(n[j]*x+n[j+1]*y+n[j+2]*z)
          if(d<=.00001)continue
          n[j]+=x*d;n[j+1]+=y*d;n[j+2]+=z*d
          moved=true
        }
      }
      if(!moved)break
    }
    return n
  }
}
