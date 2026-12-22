import {BufferAttribute,BufferGeometry,DynamicDrawUsage,Mesh,Quaternion,Vector3} from 'three'
import {clamp,smooth} from '../math/mesh.js'
import {HEAD} from '../head/archive.js'

const turn=2*Math.PI
// Remove whole triangles only. A face with one removed corner contributes
// the oriented edge on the opening. The shared loop can then be used for
// both the material seam and the attachment without duplicating a cap.
export function openRing(triangles,removed){
  const next=new Map(),keep=[]
  for(let i=0;i<triangles.length;i+=3){
    const a=triangles[i],b=triangles[i+1],c=triangles[i+2]
    if(!removed[a]&&!removed[b]&&!removed[c])keep.push(a,b,c)
    else if(removed[a]&&!removed[b]&&!removed[c])next.set(b,c)
    else if(removed[b]&&!removed[c]&&!removed[a])next.set(c,a)
    else if(removed[c]&&!removed[a]&&!removed[b])next.set(a,b)
  }
  const ring=[]
  let v=next.keys().next().value
  while(next.has(v)){
    ring.push(v)
    const n=next.get(v)
    next.delete(v)
    v=n
  }
  if(next.size||ring.length<3||v!==ring[0])throw Error('Expected one closed neck opening')
  return {ring,triangles:Uint32Array.from(keep)}
}

// Preserve connectivity around each opening. The stair steps left by
// cutting across the latitude lines can locally reverse the polar angle.
// Use monotone angular coordinates only for connecting the intervening rings.
function polar(ring,p,z){
  const theta=i=>Math.atan2(p[3*i],p[3*i+2]-z)
  let start=0
  for(let i=1;i<ring.length;i++)if(Math.abs(theta(ring[i]))<Math.abs(theta(ring[start])))start=i
  const ids=ring.slice(start).concat(ring.slice(0,start))
  const angles=ids.map((id,i)=>theta(id)+(i&&theta(id)<-.5?turn:0))
  for(let i=1;i<angles.length;i++){
    if(angles[i]-angles[i-1]>Math.PI)angles[i]-=turn
    if(angles[i]<angles[i-1]-Math.PI)angles[i]+=turn
  }
  for(let k=0;k<5;k++)for(let i=0;i<angles.length;i++){
    const prev=i?angles[i-1]:angles.at(-1)-turn,next=i+1===angles.length?angles[0]+turn:angles[i+1]
    angles[i]=.5*angles[i]+.25*(prev+next)
  }
  return {ids,angles}
}

// Stitch rings with unequal vertex counts by advancing the next angular
// sample on either edge. The last two triangles close the meridian.
export function stitch(indices,a,b){
  const m=a.angles.length,n=b.angles.length
  const next=({angles},i)=>i>=angles.length?Infinity:
    (angles[i]+(i+1===angles.length?angles[0]+turn:angles[i+1]))*.5
  let i=0,j=0
  while(i<m||j<n){
    const u=a.start+i%m,v=b.start+j%n
    if(next(a,i)<next(b,j))indices.push(u,a.start+(++i)%m,v)
    else indices.push(u,b.start+(++j)%n,v)
  }
}

// Keep the partial triangles under the jaw. Simply dropping every
// triangle crossed by the opening leaves a stair-step edge that turns
// back on itself and pinches the join when the jaw moves.
function socket(p,triangles){
  const x=i=>p[3*i]/.2093,z=i=>(p[3*i+2]+.05)/.2455
  const removed=Uint8Array.from({length:p.length/3},(_,i)=>+(p[3*i+1]<.38&&x(i)**2+z(i)**2<1))
  const cut=openRing(triangles,removed)
  const points=[],patch=[],ids=new Map()
  // Remember interpolation weights on the original edges. The opening
  // follows the jaw, including when the jaw crosses its neutral plane.
  function crossing(a,b){
    if(removed[a])return crossing(b,a)
    const key=a*removed.length+b
    if(ids.has(key))return ids.get(key)
    const u=x(a),v=z(a),dx=x(b)-u,dz=z(b)-v
    const disc=u*dx+v*dz,A=dx*dx+dz*dz
    const t=(-disc-Math.sqrt(disc*disc-A*(u*u+v*v-1)))/A
    const theta=Math.atan2((u+t*dx)*.2093,(v+t*dz)*.2455)
    const id=points.length
    points.push({a,b,t,theta:theta<0?theta+turn:theta})
    ids.set(key,id)
    return id
  }
  for(let i=0;i<triangles.length;i+=3){
    const n=removed[triangles[i]]+removed[triangles[i+1]]+removed[triangles[i+2]]
    if(!n||n===3)continue
    const edge=[]
    for(let j=0;j<3;j++){
      const a=triangles[i+j],b=triangles[i+(j+1)%3]
      if(!removed[a])edge.push(~a)
      if(removed[a]!==removed[b])edge.push(crossing(a,b))
    }
    for(let j=2;j<edge.length;j++)patch.push(edge[0],edge[j-1],edge[j])
  }
  const order=points.map((_,i)=>i).sort((i,j)=>points[i].theta-points[j].theta)
  const rim=order.map(i=>points[i])
  const toRim=new Map(order.map((id,i)=>[id,i]))
  const toOuter=new Map(cut.ring.map((id,i)=>[id,i+rim.length]))
  return {...cut,rim,angles:rim.map(r=>r.theta),patch:patch.map(i=>i<0?toOuter.get(~i):toRim.get(i))}
}

const columns=128
const circle=Array.from({length:columns},(_,i)=>i*turn/columns)
function samples(ring){
  const angles=ring.angles,n=angles.length
  return circle.map(angle=>{
    if(angle<angles[0])angle+=turn
    let i=0
    while(i+1<n&&angles[i+1]<angle)i++
    const j=(i+1)%n,end=angles[j]+(j?0:turn)
    const f=clamp((angle-angles[i])/(end-angles[i]),0,1)
    return [ring.start+i,ring.start+j,f]
  })
}

const point=(arr,id)=>new Vector3().fromArray(arr,3*id)
const mix=(arr,[i,j,t])=>point(arr,i).lerp(point(arr,j),t)

// A step in the cut edge can overtake the next ring when a single neck
// joint turns. Project only the flattened or inverted triangles outward.
// The gradient of twice the signed area at each corner is the opposite
// edge crossed with the expected outward normal. Fixed rim points never move.
function collarProjection(indices,end,fixed,points){
  const changed=new Uint8Array(points)
  const a=new Vector3(),b=new Vector3(),c=new Vector3(),n=new Vector3()
  const x=new Vector3(),y=new Vector3(),z=new Vector3(),cross=new Vector3()
  return (pos,outward,minCosine)=>{
    changed.fill(0)
    // A regular collar exits after one pass. Recheck only faces touched
    // by a neighboring correction during this pass or the previous one.
    for(let pass=0;pass<30;pass++){
      let moved=false
      for(let t=0;t<end;t+=3){
        const i=indices[t],j=indices[t+1],k=indices[t+2]
        if(changed[i]<pass&&changed[j]<pass&&changed[k]<pass)continue
        a.fromArray(pos,3*i);b.fromArray(pos,3*j);c.fromArray(pos,3*k)
        n.fromArray(outward,3*i).add(cross.fromArray(outward,3*j)).add(cross.fromArray(outward,3*k)).normalize()
        x.subVectors(b,c);y.subVectors(c,a);z.subVectors(a,b)
        cross.crossVectors(y,z)
        const area=cross.dot(n)
        // A local aspect-ratio bound keeps slivers from collapsing. Cap it
        // in skull coordinates so one long body edge cannot inflate the join.
        const minArea=Math.min(.015**2,.055*Math.max(x.lengthSq(),y.lengthSq(),z.lengthSq()))
        const target=Math.max(minArea,cross.length()*minCosine)
        if(area>=target*.9999)continue
        x.cross(n);y.cross(n);z.cross(n)
        if(i<fixed)x.set(0,0,0)
        if(j<fixed)y.set(0,0,0)
        if(k<fixed)z.set(0,0,0)
        const step=(target-area)/Math.max(1e-10,x.lengthSq()+y.lengthSq()+z.lengthSq())
        if(i>=fixed){a.addScaledVector(x,step).toArray(pos,3*i);changed[i]=pass+1}
        if(j>=fixed){b.addScaledVector(y,step).toArray(pos,3*j);changed[j]=pass+1}
        if(k>=fixed){c.addScaledVector(z,step).toArray(pos,3*k);changed[k]=pass+1}
        moved=true
      }
      if(!moved)break
    }
  }
}

function section(body){
  // Discard the old portrait at a fixed material loop on the upper neck.
  // Read its fitted radius in the bind pose, below the source jaw.
  const edges=[],p=body.anchor,t=body.triangles
  for(let k=0;k<t.length;k++){
    const a=t[k]*3,b=t[k%3===2?k-2:k+1]*3
    if(p[a+1]>1.4&&p[a+1]<1.54)edges.push(a,b)
  }
  return (rest,y)=>{
    let width=0,front=-Infinity,back=Infinity
    for(let k=0;k<edges.length;k+=2){
      const a=edges[k],b=edges[k+1],lo=rest[a+1],hi=rest[b+1]
      if(!(lo<=y&&hi>y))continue
      const u=(y-lo)/(hi-lo),x=rest[a]+u*(rest[b]-rest[a]),z=rest[a+2]+u*(rest[b+2]-rest[a+2])
      width=Math.max(width,Math.abs(x))
      front=Math.max(front,z);back=Math.min(back,z)
    }
    return {width,front,back}
  }
}

// A skinned junction between the upper torso and the floor of the skull.
// The outside rows follow the exact poses of the two meshes. The middle
// follows the neck joints so head turns do not turn the shoulders with it.
export function animeNeck(body,rig){
  const source=body.anchor
  const removed=Uint8Array.from({length:body.vertexCount},(_,i)=>+(i<HEAD&&source[3*i+1]>1.466-.01*smooth(.012,.049,source[3*i+2])))
  const cut=openRing(body.triangles,removed)
  const skull=rig.getObjectByName('Anime face').geometry
  const p=skull.attributes.position.array
  const opening=socket(p,skull.index.array)
  skull.setIndex(new BufferAttribute(opening.triangles,1))
  const bottom=polar(cut.ring,source,0)
  const top={angles:opening.angles}
  const lower=8,upper=15,rows=lower+upper
  bottom.start=0
  const row=j=>bottom.ids.length+(j-1)*columns
  top.start=row(rows)
  const outer=top.start+opening.rim.length,count=outer+opening.ring.length
  const geo=new BufferGeometry()
  const indices=[],pos=new Float32Array(3*count),weights=new Float32Array(count)
  const normals=new Float32Array(pos.length)
  const ringNormals=new Float32Array(columns*3),originalRing=new Float32Array(columns*3)
  let last=bottom,collarEnd
  for(let j=1;j<=rows;j++){
    const ring=j===rows?top:{angles:circle,start:row(j)}
    const weight=j<=lower?.25*j/lower:.25+.75*(j-lower)/upper
    weights.fill(weight,ring.start,ring.start+ring.angles.length)
    stitch(indices,last,ring)
    if(j===lower)collarEnd=indices.length
    last=ring
  }
  const orientCollar=collarProjection(indices,collarEnd,row(1),row(lower+1))
  indices.push(...opening.patch.map(i=>top.start+i))
  weights.fill(1,outer)
  geo.setAttribute('position',new BufferAttribute(pos,3).setUsage(DynamicDrawUsage))
  geo.setAttribute('normal',new BufferAttribute(normals,3).setUsage(DynamicDrawUsage))
  geo.setAttribute('neck',new BufferAttribute(weights,1))
  geo.setAttribute('ear',new BufferAttribute(new Int8Array(pos.length),3))
  geo.setIndex(indices)
  const mesh=new Mesh(geo,rig.getObjectByName('Anime face').material)
  mesh.name='Anime neck'
  rig.add(mesh)
  const lo=samples(bottom),hi=samples(top),sectionAt=section(body)
  const n1=body.jointNames.indexOf('neck_01'),n2=body.jointNames.indexOf('neck_02')
  const local=new Quaternion(),turnAt=new Quaternion(),from=new Quaternion(),lowerTurn=new Quaternion()
  const center=new Vector3(),origin=new Vector3(),temp=new Vector3()
  let rx,rz,depth,twist,minCosine
  function prepare(m){
    const unit=rig.scale.x
    local.copy(rig.quaternion).invert()
    const joint=k=>point(m.joints,k)
    const base=point(m.restJoints,n1).lerp(point(m.restJoints,n2),.57)
    const {width,front,back}=sectionAt(m.restBodyPositions??m.restPositions,base.y)
    rx=clamp(width*.94/unit,.111,.221)
    rz=Number.isFinite(front)?clamp((front-back)*.48/unit,.126,.222):rx
    depth=Number.isFinite(front)?clamp(((front+back)*.5-base.z)/unit,-.045,.079):0
    from.fromArray(m.restRotations,4*n2).normalize().invert()
    turnAt.fromArray(m.rotations,4*n2).normalize().multiply(from).premultiply(local)
    // The atlas sits below the source head pivot. Rotate the portrait
    // around the base of the skull, keeping the chin clear of the neck.
    const axis=new Vector3(0,1,0).applyQuaternion(turnAt)
    const nod=smooth(0,.63,-axis.z)
    const pivot=new Vector3(0,-.17-.16*nod,.041).multiplyScalar(unit)
    const shift=pivot.clone().applyQuaternion(turnAt).sub(pivot)
    shift.addScaledVector(axis,Math.max(0,-axis.z)*.13*unit)
    from.fromArray(m.restRotations,4*n1).normalize().invert()
    lowerTurn.fromArray(m.rotations,4*n1).normalize().multiply(from).premultiply(local)
    // At the end of a deep bend the socket can swing through the collar.
    // Give it clearance along both up axes. Lifting along the neck alone
    // would push the bridge back through the jaw in a forward bend.
    const up=new Vector3(0,1,0)
    const side=smooth(.60,.98,Math.abs(axis.x))
    const pitch=smooth(.84,.99,axis.z)+smooth(.70,.99,-axis.z)
    const bend=axis.z-temp.copy(up).applyQuaternion(lowerTurn).z
    const lift=Math.min(.16,Math.hypot(.16*side,.16*pitch,.13*smooth(.28,.64,bend)))
    if(lift)shift.addScaledVector(axis.lerp(up,.65).normalize(),unit*lift)
    rig.position.add(shift.applyQuaternion(rig.quaternion))
    // During flexion the throat normal turns away from the interpolated
    // radius. Allow that angle while still requiring positive signed area.
    minCosine=.72-.47*smooth(.15,.38,bend)
    // The middle section sits between the neck joints. Transport its
    // meridians in that frame while the skull keeps its own pivot above.
    // Carry more of the axial twist with the upper joint than the tilt.
    const yaw=Math.abs(from.copy(turnAt).invert().multiply(lowerTurn).y)
    turnAt.slerp(lowerTurn,.58-.12*smooth(.04,.19,yaw))
    twist=2*Math.atan2(turnAt.y,turnAt.w)
    if(twist>Math.PI)twist-=turn
    if(twist< -Math.PI)twist+=turn
    origin.copy(rig.position)
    center.copy(joint(n1)).lerp(joint(n2),.57).sub(origin).applyQuaternion(local).divideScalar(unit)
  }
  // The irregular body opening can cause the view-facing normal to
  // reverse twice near the silhouette, drawing a second line. Relax only
  // around interior collar rings. Both attachment loops retain their normals.
  function softenCollarNormals(edge){
    const n=ringNormals.length
    for(let j=1;j<=lower;j++){
      const start=row(j)*3,w=weights[row(j)]
      const ring=normals.subarray(start,start+n)
      const gain=.65*smooth(0,.04,w)*smooth(.27,.15,w)
      originalRing.set(ring)
      for(let pass=0;pass<6;pass++){
        ringNormals.set(ring)
        for(let i=0;i<n;i++){
          const mean=(ringNormals[(i+n-3)%n]+ringNormals[(i+3)%n])*.5
          ring[i]+=gain*(mean-ringNormals[i])
        }
      }
      // Bound the turn to roughly nine degrees even during a deep nod.
      for(let i=0;i<n;i+=3){
        edge.fromArray(originalRing,i)
        temp.fromArray(ring,i).normalize().sub(edge).clampLength(0,.16)
          .add(edge).normalize().toArray(ring,i)
      }
    }
  }
  function update(m){
    const unit=rig.scale.x
    const sn=skull.attributes.normal.array
    bottom.ids.forEach((id,k)=>{
      temp.fromArray(m.positions,id*3).sub(origin).applyQuaternion(local).divideScalar(unit).toArray(pos,3*k)
      temp.fromArray(m.normals,id*3).applyQuaternion(local).toArray(normals,3*k)
    })
    opening.ring.forEach((id,k)=>{
      temp.fromArray(p,3*id).toArray(pos,3*(outer+k))
      temp.fromArray(sn,3*id).toArray(normals,3*(outer+k))
    })
    opening.rim.forEach(({a,b,t},k)=>{
      const i=3*(top.start+k)
      temp.fromArray(p,3*a).lerp(point(p,b),t).toArray(pos,i)
      temp.fromArray(sn,3*a).lerp(point(sn,b),t).normalize().toArray(normals,i)
    })
    // Keep the middle ring above the highest step of a tilted cut.
    const heightAxis=new Vector3(0,1,0).applyQuaternion(turnAt)
    let topEdge=-Infinity
    for(let k=0;k<bottom.ids.length;k++)
      topEdge=Math.max(topEdge,temp.fromArray(pos,3*k).dot(heightAxis))
    const clearance=Math.max(0,topEdge+.026-center.dot(heightAxis))
    const middleCenter=center.clone().addScaledVector(heightAxis,clearance)
    const axis=new Vector3(0,1,.19).applyQuaternion(turnAt).normalize()
    const {neckAxis,neckCenter,neckFade}=mesh.material.uniforms
    neckAxis.value.copy(axis)
    neckCenter.value.set(0,0,depth).applyQuaternion(turnAt).add(middleCenter)
    // Fade by height above the highest cut edge. The rows below the
    // middle ring have uneven spacing and would scallop the jaw shadow.
    // The clearance above guarantees an interval of at least .026.
    neckFade.value.set(heightAxis.x,heightAxis.y,heightAxis.z,-topEdge)
      .multiplyScalar(1/(middleCenter.dot(heightAxis)-topEdge))
    const cap=hi.map(sample=>mix(pos,sample))
    const end=hi.map(sample=>mix(normals,sample).normalize())
    const tip=new Vector3(),direction=new Vector3(),belt=new Vector3(),edge=new Vector3()
    const up=new Vector3(),into=new Vector3(),vertical=new Vector3(0,1,0)
    for(let i=0;i<columns;i++){
      const a=circle[i],x=Math.sin(a),z=Math.cos(a)
      const base=mix(pos,lo[i]),n=mix(normals,lo[i]).normalize()
      const waist=new Vector3(x*rx,0,z*rz+depth).applyQuaternion(turnAt).add(middleCenter)
      const radial=new Vector3(x,0,z).applyQuaternion(turnAt)
      const start=axis.clone().addScaledVector(radial,-clamp(n.dot(axis)/Math.max(.3,n.dot(radial)),0,2.5))
      const d=Math.max(.012,waist.clone().sub(base).dot(axis))
      function cubic(index,t,a,b,u,v){
        const f=1-t
        temp.copy(a).multiplyScalar(f*f*(1+2*t)).addScaledVector(b,t*t*(1+2*f))
          .addScaledVector(u,t*f*f).addScaledVector(v,-f*t*t)
          .toArray(pos,3*(row(index)+i))
      }
      const first=start.multiplyScalar(d),middle=axis.clone().multiplyScalar(d*.9)
      for(let j=1;j<=lower;j++){
        cubic(j,j/lower,base,waist,first,middle)
        // Use the normal buffer as a temporary orientation field until
        // computeVertexNormals replaces it with the final surface normals.
        temp.copy(n).lerp(radial,j/lower).normalize().toArray(normals,3*(row(j)+i))
      }
      // Transport meridians around the moving head. Connecting fixed
      // indices directly would flatten the throat during a large turn.
      for(let j=1;j<upper;j++){
        const t=j/upper,phi=a-twist*t,angle=phi+twist
        belt.set(rx*Math.sin(phi),0,rz*Math.cos(phi)+depth).applyQuaternion(turnAt).add(middleCenter)
        const f=(angle/turn+1)*columns,k=Math.floor(f)%columns,h=(k+1)%columns
        tip.copy(cap[k]).lerp(cap[h],f%1)
        direction.copy(end[k]).lerp(end[h],f%1).normalize()
        edge.set(Math.sin(angle),0,Math.cos(angle))
        const back=smooth(.4,-.9,edge.z),length=tip.distanceTo(belt)
        up.copy(axis).multiplyScalar(length*(1.05+.18*back))
        into.copy(edge).multiplyScalar(-direction.y).addScaledVector(vertical,direction.dot(edge))
          .normalize().multiplyScalar(length*(.83+.12*back))
        cubic(lower+j,t,belt,tip,up,into)
      }
    }
    orientCollar(pos,normals,minCosine)
    geo.computeVertexNormals()
    softenCollarNormals(edge)
    bottom.ids.forEach((id,k)=>temp.fromArray(m.normals,id*3).applyQuaternion(local).toArray(normals,3*k))
    opening.ring.forEach((id,k)=>temp.fromArray(sn,id*3).toArray(normals,3*(outer+k)))
    opening.rim.forEach(({a,b,t},k)=>temp.fromArray(sn,3*a).lerp(point(sn,b),t).normalize().toArray(normals,3*(top.start+k)))
    geo.attributes.position.needsUpdate=true
    geo.attributes.normal.needsUpdate=true
    geo.computeBoundingSphere()
  }
  return {prepare,update,removed,triangles:cut.triangles,dispose:()=>geo.dispose()}
}

// The material may expand UV seams or refine toe contact. Share its live
// attributes and filter just the draw indices through the source map.
export function neckSurface(){
  let input,layout,trimmed
  function update(source,neck){
    if(!neck?.group.visible)return source
    const {toWelded:map,contactLayout}=source.userData
    if(source!==input||layout!==contactLayout){
      trimmed?.dispose()
      trimmed=new BufferGeometry()
      if(!map)trimmed.setIndex(new BufferAttribute(neck.triangles,1))
      else{
        const t=source.index.array,keep=[]
        const end=Math.min(t.length,source.drawRange.start+source.drawRange.count)
        const removed=i=>neck.removed[map[t[i]]]
        for(let i=source.drawRange.start;i<end;i+=3){
          if(removed(i)||removed(i+1)||removed(i+2))continue
          keep.push(t[i],t[i+1],t[i+2])
        }
        trimmed.setIndex(keep)
      }
      trimmed.userData=source.userData
      trimmed.attributes=source.attributes
      input=source
      layout=contactLayout
    }
    trimmed.boundingBox=source.boundingBox
    trimmed.boundingSphere=source.boundingSphere
    return trimmed
  }
  return {update,dispose:()=>trimmed?.dispose()}
}
