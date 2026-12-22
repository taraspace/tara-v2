import {layerTree} from '../clothing/cloth-contact.js'
import {smooth} from '../math/mesh.js'

// Quasi-static unilateral contact between adjacent digit surfaces. Bind the
// welded vertex IDs once. No history or velocity is shared across poses.
// Distances are metres. The band is submillimetre, on the scale of the
// surface sampling error and the existing 0.46 mm digit clearance.
const shell=.00054,search=.0035

// A curled fifth toe can fold against its own web before meeting the
// fourth. Limit the gather by the remaining transverse clearance to the
// less mobile proximal skin, accounting for how both endpoints move.
export function webLimit(ray){
  const tip=ray.surface.filter(v=>v.rayWeight>.75)
  const base=ray.surface.filter(v=>v.rayWeight<.5)
  return (p,{x,y,z},travel)=>{
    const demand=travel
    for(const a of tip){
      const i=a.k
      for(const b of base){
        const j=b.k
        const dx=p[i]-p[j],dy=p[i+1]-p[j+1],dz=p[i+2]-p[j+2]
        const distance=dx*dx+dy*dy+dz*dz
        if(distance>.006**2)continue
        const along=dx*x+dy*y+dz*z
        if(along<=0)continue
        const lateral=Math.sqrt(Math.max(0,distance-along*along))
        if(lateral>=.0011)continue
        const gap=Math.max(0,along-.00046)/(a.rayWeight-b.rayWeight)
        travel=Math.max(travel,demand+smooth(.0011,.00042,lateral)*(-gap-demand))
      }
    }
    return travel
  }
}

export function createToeSurfaceContact(triangles,rays,nailMask){
  const map=new Map(),points=[]
  const patches=rays.map(({walls},d)=>{
    const sides=walls.map(wall=>wall.map(({k,mobility})=>{
      const i=points.length
      map.set(k/3,i)
      points.push({k,d,mobility:nailMask?.[k/3]?0:mobility,links:new Set(),w:0,area:0,depth:0,pressure:0,share:0})
      return i
    }))
    return {sides,indices:[]}
  })
  for(let f=0;f<triangles.length;f+=3){
    const i=map.get(triangles[f]),j=map.get(triangles[f+1]),k=map.get(triangles[f+2])
    if(i===undefined||j===undefined||k===undefined)continue
    const a=points[i],b=points[j],c=points[k]
    if(a.d!==b.d||a.d!==c.d)continue
    patches[a.d].indices.push(i,j,k)
    a.links.add(j).add(k);b.links.add(i).add(k);c.links.add(i).add(j)
  }
  for(const v of points)v.links=Array.from(v.links)
  const p=new Float32Array(points.length*3),n=new Float32Array(p.length)
  const delta=new Float32Array(p.length)
  for(const patch of patches){
    patch.positions=p
    patch.tree=null
  }

  // The norm of each summed face normal is proportional to that vertex's
  // support area. The common scale factor cancels in volume redistribution.
  function frame(){
    n.fill(0)
    for(const patch of patches){
      const {indices:t}=patch
      if(!t.length)continue
      if(!patch.tree)patch.tree=layerTree(patch)
      else patch.tree.refit()
      for(let f=0;f<t.length;f+=3){
        const i=3*t[f],j=3*t[f+1],k=3*t[f+2]
        const ax=p[j]-p[i],ay=p[j+1]-p[i+1],az=p[j+2]-p[i+2]
        const bx=p[k]-p[i],by=p[k+1]-p[i+1],bz=p[k+2]-p[i+2]
        const x=ay*bz-az*by,y=az*bx-ax*bz,z=ax*by-ay*bx
        for(let h=f;h<f+3;h++){
          const j=t[h]*3
          n[j]+=x;n[j+1]+=y;n[j+2]+=z
        }
      }
    }
    for(let i=0,k=0;i<points.length;i++,k+=3){
      const a=Math.sqrt(n[k]**2+n[k+1]**2+n[k+2]**2)
      points[i].area=a
      if(a>1e-14){n[k]/=a;n[k+1]/=a;n[k+2]/=a}
    }
  }

  // Project each vertex against its closest opposing triangle in both
  // directions. Distribute the normal correction with barycentric gradients
  // and inverse mass weights. Pins remain colliders, including nail margins.
  function push(i,x,y,z,d){
    const v=points[i],k=3*i
    const amount=d*v.w
    if(!amount)return
    delta[k]+=x*amount;delta[k+1]+=y*amount;delta[k+2]+=z*amount
    v.pressure+=1
  }
  let overlap=0
  function query(side,target){
    const {tree,indices}=target
    if(!tree)return
    for(const i of side){
      const k=3*i
      if(!tree.closest(p[k],p[k+1],p[k+2],search))continue
      const {nx:x,ny:y,nz:z,dx,dy,dz,face,u,v}=tree
      // An open patch boundary seen edge-on is not a skin contact.
      if(x*n[k]+y*n[k+1]+z*n[k+2]>-.18)continue
      const gap=dx*x+dy*y+dz*z
      if(gap>=shell||dx*dx+dy*dy+dz*dz-gap*gap>.00052**2)continue
      const a=indices[face],b=indices[face+1],c=indices[face+2],w=1-u-v
      const mass=points[i].w+w*w*points[a].w+u*u*points[b].w+v*v*points[c].w
      if(mass<1e-5)continue
      overlap=Math.max(overlap,-gap)
      const d=Math.min(.0015,(shell-gap)/Math.max(.35,mass))
      push(i,x,y,z,d)
      push(a,x,y,z,-w*d);push(b,x,y,z,-u*d);push(c,x,y,z,-v*d)
    }
  }
  function project(amount){
    frame()
    overlap=0
    delta.fill(0)
    for(const v of points)v.pressure=0
    for(let i=1;i<patches.length;i++){
      const a=patches[i-1],b=patches[i]
      query(a.sides[1],b);query(b.sides[0],a)
    }
    let active=false
    for(let i=0,k=0;i<points.length;i++,k+=3){
      const v=points[i]
      if(!v.pressure)continue
      const s=amount/v.pressure
      const x=delta[k]*s,y=delta[k+1]*s,z=delta[k+2]*s
      const depth=Math.max(0,-x*n[k]-y*n[k+1]-z*n[k+2])
      if(depth<=1e-9)continue
      active=true
      v.depth+=depth
      p[k]+=x;p[k+1]+=y;p[k+2]+=z
    }
    return active
  }
  function bulge(){
    // Return a fraction of the displaced volume to unloaded, mobile
    // one-ring neighbors. Cap the rise to avoid a spike at a narrow seam.
    for(const v of points){
      if(!v.depth)continue
      let area=0
      for(const j of v.links){
        const b=points[j]
        if(!b.depth)area+=b.area*b.w
      }
      if(!area)continue
      const height=.65*v.depth*v.area/area
      for(const j of v.links){
        const b=points[j]
        if(!b.depth)b.share+=height*b.w
      }
    }
    for(let i=0,k=0;i<points.length;i++,k+=3){
      const v=points[i]
      if(!v.share)continue
      const d=Math.min(v.share,.00032*v.w)
      p[k]+=n[k]*d;p[k+1]+=n[k+1]*d;p[k+2]+=n[k+2]*d
    }
  }
  return (positions,amount,ground)=>{
    if(!amount||!points.length)return
    for(let i=0,k=0;i<points.length;i++,k+=3){
      const v=points[i],j=v.k
      p[k]=positions[j];p[k+1]=positions[j+1];p[k+2]=positions[j+2]
      v.w=v.mobility*(ground?smooth(.0004,.003,p[k+1]):1)
      v.depth=v.share=0
    }
    if(!project(amount))return
    bulge()
    // Recheck after the bulge and after plantar loading. Keep all changes
    // local to the contact patches even if the source is double precision.
    // Wide, asymmetrically packed pulp may enter the opposing mesh by
    // several millimetres. Refit only while a loaded patch still overlaps.
    for(let pass=0;pass<4;pass++){
      if(!project(amount)||!overlap)break
    }
    for(let i=0,k=0;i<points.length;i++,k+=3){
      const v=points[i],j=v.k
      if(!v.depth&&!v.share)continue
      positions[j]=p[k]
      positions[j+1]=ground?Math.max(0,p[k+1]):p[k+1]
      positions[j+2]=p[k+2]
    }
  }
}
