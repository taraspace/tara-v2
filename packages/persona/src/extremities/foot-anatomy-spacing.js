import {Box3,BufferAttribute,BufferGeometry,Triangle,Vector3} from 'three'
import {MeshBVH} from 'three-mesh-bvh'

// Several adjoining articular surfaces of the fitted source atlas overlap
// in neutral. Reserve space only around those facets, before rigid binding.
// The private source buffers remain unchanged.
export function seatCortex(parts){
  const bones=parts.filter(p=>p.kind==='bone').map(p=>{
    const g=new BufferGeometry()
    g.setAttribute('position',new BufferAttribute(p.pts,3))
    g.setIndex(new BufferAttribute(p.faces,1))
    g.computeVertexNormals()
    return {p,g,bounds:new Box3().setFromArray(p.pts).expandByScalar(2),
      tree:new MeshBVH(g,{indirect:true})}
  })
  const fitted=new Map(),triangle=new Triangle(),q=new Vector3(),n=new Vector3(),hit={point:new Vector3()}
  for(const {p,g,bounds} of bones){
    const seated=p.pts.slice()
    const heel=p.name.endsWith('calcaneus')&&bounds.getSize(q).y
    const inset=new Float32Array(p.pts.length/3)
    for(const other of bones){
      if(other.p===p||!bounds.intersectsBox(other.bounds))continue
      const {faces}=other.p
      for(let i=0;i<inset.length;i++){
        q.fromArray(p.pts,3*i)
        if(!other.bounds.containsPoint(q))continue
        const near=other.tree.closestPointToPoint(q,hit,0,3.5)
        if(!near)continue
        const k=near.faceIndex*3
        triangle.setFromAttributeAndIndices(other.g.attributes.position,faces[k],faces[k+1],faces[k+2])
        const depth=q.sub(hit.point).dot(triangle.getNormal(n))<0?-near.distance:near.distance
        const reserve=p.joint===0||other.p.joint===0||heel||other.p.name.endsWith('calcaneus')?4:2.45
        inset[i]=Math.max(inset[i],Math.min(3,(reserve-depth)*.61))
      }
    }
    for(let i=0;i<inset.length;i++){
      n.fromBufferAttribute(g.attributes.normal,i)
      q.fromArray(p.pts,3*i).addScaledVector(n,-inset[i])
      if(heel){
        // Reserve part of the inferior calcaneal volume for heel travel
        // in the bind fit. Leave the superior facet and cuboid unchanged.
        const t=Math.max(0,Math.min(1,(bounds.min.y+.6*heel-q.y)/(.6*heel)))
        const u=Math.max(0,Math.min(1,(bounds.max.z-8-q.z)/(.6*heel)))
        q.y+=.11*heel*t*t*(3-2*t)*u*u*(3-2*u)
      }
      q.toArray(seated,3*i)
    }
    // The atlas contains some tiny facets. Diffuse displacement in
    // millimetres, not by vertex count, so seats do not invert them.
    const result=p.pts.slice(),reach=p.joint===0?8:4
    for(let j=0;j<result.length;j+=3){
      let x=0,y=0,z=0,w=0
      for(let k=0;k<result.length;k+=3){
        const dx=p.pts[j]-p.pts[k],dy=p.pts[j+1]-p.pts[k+1],dz=p.pts[j+2]-p.pts[k+2]
        const r=1-(dx*dx+dy*dy+dz*dz)/(reach*reach)
        if(r<=0)continue
        w+=r*r
        x+=(seated[k]-p.pts[k])*r*r
        y+=(seated[k+1]-p.pts[k+1])*r*r
        z+=(seated[k+2]-p.pts[k+2])*r*r
      }
      result[j]+=x/w
      result[j+1]+=y/w
      result[j+2]+=z/w
    }
    // In very slender facets a sub-millimetre difference in displacement
    // can reverse the winding. Relax only those differential offsets.
    const faceNormal=(arr,i,out)=>{
      triangle.a.fromArray(arr,3*p.faces[i])
      triangle.b.fromArray(arr,3*p.faces[i+1])
      triangle.c.fromArray(arr,3*p.faces[i+2])
      return triangle.getNormal(out)
    }
    for(let pass=0;pass<5;pass++){
      let changed=false
      for(let i=0;i<p.faces.length;i+=3){
        if(faceNormal(result,i,q).dot(faceNormal(p.pts,i,n))>.2)continue
        changed=true
        for(let j=0;j<3;j++){
          const a=3*p.faces[i]+j,b=3*p.faces[i+1]+j,c=3*p.faces[i+2]+j
          const offset=(result[a]+result[b]+result[c]-p.pts[a]-p.pts[b]-p.pts[c])/3
          for(const k of [a,b,c])result[k]=.5*(result[k]+p.pts[k]+offset)
        }
      }
      if(!changed)break
    }
    fitted.set(p.id,result)
  }
  for(const {g} of bones)g.dispose()
  return fitted
}

const q=new Vector3()
function mean(p,indices,out){
  out.set(0,0,0)
  for(const k of indices)out.add(q.fromArray(p,k))
  return out.multiplyScalar(1/indices.length)
}
function range(p,indices,n){
  let low=Infinity,high=-Infinity
  for(const k of indices){
    const d=p[k]*n.x+p[k+1]*n.y+p[k+2]*n.z
    low=Math.min(low,d)
    high=Math.max(high,d)
  }
  return {low,high}
}
function compress(p,indices,n,base,scale){
  if(scale>=1)return
  for(const k of indices){
    const x=q.fromArray(p,k).dot(n)
    q.addScaledVector(n,(x-base)*(scale-1)).toArray(p,k)
  }
}

// Chambers yield between the local plantar surface and the lowest nearby
// cortical support. Build candidates in material space to avoid choosing
// the wrong bone as the ankle turns or a toe curls over its neighbour.
export function padStops(sources,parts){
  const pads=[],pairs=[]
  for(const src of sources){
    if(src.kind!=='pad')continue
    const bounds=new Box3().setFromArray(src.pts),center=bounds.getCenter(new Vector3())
    const {positions}=parts.find(p=>p.id===src.id)
    const lower=[],upper=[],all=[],stops=[]
    for(let k=0;k<src.pts.length;k+=3){
      all.push(k)
      const y=src.pts[k+1]
      if(y<.5*(bounds.min.y+center.y))lower.push(k)
      if(y>.5*(bounds.max.y+center.y))upper.push(k)
    }
    for(const bone of sources){
      if(bone.kind!=='bone')continue
      const indices=[]
      for(let k=0;k<bone.pts.length;k+=3){
        q.fromArray(bone.pts,k)
        if(q.x<bounds.min.x||q.x>bounds.max.x||q.z<bounds.min.z||q.z>bounds.max.z)continue
        if(q.y<bounds.max.y+4)indices.push(k)
      }
      if(indices.length)stops.push({p:parts.find(p=>p.id===bone.id).positions,indices})
    }
    const lateral=[[],[]],length=[[],[]]
    for(const k of all){
      lateral[+(src.pts[k]>center.x)].push(k)
      length[+(src.pts[k+2]>center.z)].push(k)
    }
    const pad={p:positions,mode:src.mode,bounds,all,lower,upper,stops,center,lateral,length}
    for(const other of pads)if(other.mode===src.mode&&other.bounds.intersectsBox(bounds))pairs.push([other,pad])
    pads.push(pad)
  }
  const axis=new Vector3(),base=new Vector3(),x=new Vector3(),z=new Vector3(),up=new Vector3()
  function span(p,[a,b],out){
    return mean(p,b,out).sub(mean(p,a,base))
  }
  return ()=>{
    for(const pad of pads){
      const {p,lower,upper,all,stops}=pad
      span(p,pad.lateral,x)
      span(p,pad.length,z)
      span(p,[lower,upper],up)
      axis.crossVectors(z,x).normalize()
      if(axis.dot(up)<0)axis.negate()
      const {low,high}=range(p,all,axis)
      let limit=high
      for(const stop of stops)limit=Math.min(limit,range(stop.p,stop.indices,axis).low-.00025)
      mean(p,lower,base)
      const pivot=low+.5*(base.dot(axis)-low)
      const scale=Math.max(.26,(limit-pivot)/(high-pivot))
      if(scale<1){
        // Take up slack near the curved rim rather than pushing those
        // vertices out through the rounded edge of the heel or toe.
        base.addScaledVector(axis,pivot-base.dot(axis))
        for(const k of all)q.fromArray(p,k).lerp(base,1-scale).toArray(p,k)
      }
      mean(p,all,pad.center)
    }
    for(const [a,b] of pairs){
      axis.subVectors(b.center,a.center).normalize()
      const left=range(a.p,a.all,axis),right=range(b.p,b.all,axis)
      const loss=(left.high-right.low+.0002)*.5
      if(loss<=0)continue
      const x=axis.dot(a.center),y=axis.dot(b.center)
      compress(a.p,a.all,axis,x,Math.max(.65,1-loss/(left.high-x)))
      compress(b.p,b.all,axis,y,Math.max(.65,1-loss/(y-right.low)))
    }
  }
}
