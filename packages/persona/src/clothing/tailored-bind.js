import {Quaternion,Vector3} from 'three'
import {bodyColliders} from './cloth-contact.js'

// A sparse lattice keeps overlapping trim, stitching, buttons and underlying
// fabric together. Each occupied corner follows the underlying skin triangle
// plus its offset rotated by the dominant local joint.
export function bind(body,ref,p,tree=bodyColliders({triangles:body.triangles},ref)[0].tree){
  const stride=.022,t=body.triangles
  const {offsets,jointIds,weights}=ref.skin
  const cells=[],ids=new Map(),corners=new Uint32Array(p.length/3*8),blend=new Float32Array(corners.length)
  const rot=[],inv=[]
  function corner(i,j,k){
    const key=i*1e6+j*1000+k
    if(ids.has(key))return ids.get(key)
    const x=i*stride,y=j*stride,z=k*stride
    tree.closest(x,y,z,Infinity,null)
    const a=t[tree.face],b=t[tree.face+1],c=t[tree.face+2]
    const u=tree.u,v=tree.v,w=1-u-v,ix=w>u&&w>v?a:u>v?b:c
    let joint=0,best=0
    for(let h=offsets[ix];h<offsets[ix+1];h++)if(weights[h]>best){best=weights[h];joint=jointIds[h]}
    if(!rot[joint]){
      rot[joint]=new Quaternion()
      inv[joint]=new Quaternion().fromArray(ref.rotations,4*joint).invert()
    }
    const id=cells.length
    cells.push({a:3*a,b:3*b,c:3*c,u,v,w,joint,offset:new Vector3(tree.dx,tree.dy,tree.dz)})
    ids.set(key,id)
    return id
  }
  for(let i=0,h=0;i<p.length;i+=3){
    const x=p[i]/stride,y=p[i+1]/stride,z=p[i+2]/stride
    const a=Math.floor(x),b=Math.floor(y),c=Math.floor(z)
    for(let l=0;l<8;l++,h++){
      const dx=l&1,dy=l>>1&1,dz=l>>2
      corners[h]=corner(a+dx,b+dy,c+dz)
      blend[h]=(dx?x-a:1-x+a)*(dy?y-b:1-y+b)*(dz?z-c:1-z+c)
    }
  }
  const samples=new Float32Array(cells.length*3),q=new Vector3()
  function follow(frame,out){
    const src=frame.positions
    for(let j=0;j<rot.length;j++)if(rot[j])rot[j].fromArray(frame.rotations,j*4).multiply(inv[j])
    for(let j=0;j<cells.length;j++){
      const {a,b,c,u,v,w,joint,offset}=cells[j]
      q.copy(offset).applyQuaternion(rot[joint]).toArray(samples,3*j)
      for(let k=0;k<3;k++)samples[3*j+k]+=w*src[a+k]+u*src[b+k]+v*src[c+k]
    }
    interpolate(out)
  }
  function interpolate(out){
    for(let i=0,h=0;i<p.length;i+=3){
      let x=0,y=0,z=0
      for(let n=0;n<8;n++,h++){
        const j=3*corners[h],w=blend[h]
        x+=w*samples[j];y+=w*samples[j+1];z+=w*samples[j+2]
      }
      out[i]=x;out[i+1]=y;out[i+2]=z
    }
  }
  follow.surface=({delta,scale},out)=>{
    for(let j=0;j<cells.length;j++){
      const {a,b,c,u,v,w}=cells[j]
      for(let k=0;k<3;k++)samples[3*j+k]=w*delta[a+k]+u*delta[b+k]+v*delta[c+k]
    }
    interpolate(out)
    for(let i=0;i<out.length;i++)out[i]=p[i]+scale*out[i]
  }
  // Rotate the saved displacement with the same lattice as the cut. This
  // preserves the baked folds as the wearer moves without re-running NeDO.
  follow.drape=(frame,out,delta,rotations)=>{
    const inverse=new Quaternion()
    for(let j=0;j<rot.length;j++)if(rot[j]){
      rot[j].fromArray(frame.rotations,4*j).multiply(inverse.fromArray(rotations,4*j).invert())
    }
    for(let i=0,h=0;i<delta.length;i+=3){
      let x=0,y=0,z=0
      for(let n=0;n<8;n++,h++){
        q.fromArray(delta,i).applyQuaternion(rot[cells[corners[h]].joint])
        x+=blend[h]*q.x;y+=blend[h]*q.y;z+=blend[h]*q.z
      }
      out[i]+=x;out[i+1]+=y;out[i+2]+=z
    }
  }
  return follow
}
