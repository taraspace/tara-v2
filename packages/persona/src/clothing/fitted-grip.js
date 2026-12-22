import {Box3,Triangle,Vector3} from 'three'
import {clamp,smooth} from '../math/mesh.js'
import {gripCollider} from './cloth-contact.js'
import {damageHold} from './definitions.js'
import {connectedPatch,stitches} from './fitted-patch.js'

const sample=new Vector3()
function interpolate(out,p,{corners,barycentric}){
  out.set(0,0,0)
  for(let j=0;j<corners.length;j++)out.addScaledVector(sample.fromArray(p,3*corners[j]),barycentric[j])
  return out
}

// Retain the point under the cursor in posed space and on the neutral
// garment. Fold UV seam duplicates back onto their physical stitches.
export function enrichPick(shell,face,localVector,selection){
  const p=shell.attrs.position
  const ids=[face.a,face.b,face.c],corners=ids.map(i=>shell.baseVertex[i])
  const [a,b,c]=ids.map(i=>new Vector3().fromArray(p,3*i))
  const w=Triangle.getBarycoord(localVector,a,b,c,new Vector3())
  if(!w||!Number.isFinite(w.x+w.y+w.z)||Math.min(w.x,w.y,w.z)<-1e-4)return null
  w.clampScalar(0,1).divideScalar(w.manhattanLength())
  const pick={...selection,corners,barycentric:w.toArray(),start:localVector.clone()}
  pick.center=interpolate(new Vector3(),shell.ref,pick)
  return pick
}

// Match the compression limit to the steepest stretch gradient on the
// actual posed mesh. Measure once per grab, including its outer boundary.
function pullGradient(shell,ids,weights){
  const {offsets,neighbors}=stitches(shell),p=shell.origin
  let steepest=0
  for(const i of ids){
    const a=3*i
    for(let e=offsets[i];e<offsets[i+1];e++){
      const j=neighbors[e],change=weights[i]-weights[j]
      if(change<=0||(shell.cutDamage??shell.attrs.damage)[j]>=.999)continue
      const b=3*j,x=p[a]-p[b],y=p[a+1]-p[b+1],z=p[a+2]-p[b+2]
      const length=Math.sqrt(x*x+y*y+z*z)
      if(length>.0001)steepest=Math.max(steepest,change/length)
    }
  }
  return steepest
}

// Girl_P's serialized settings differ from StockingMousePull's defaults.
// In metres the leg lifts by 10 cm and the toe by 3 cm. The forefoot
// transitions into the shin in material space even on an animated rig.
export function prepareGrip(shell,h,selection){
  const {attrs,normal,ref,origin}=shell
  if(selection?.center)h.center=selection.center.clone()
  if(selection?.start)h.start=selection.start.clone()
  else h.start??=new Vector3().fromArray(attrs.position,3*h.index)
  h.region=selection?.region??h.region??shell.keys[shell.part[h.index]]
  h.sign=h.center.x>0?1:-1
  h.progress??=0
  const grip=h.grip={
    corners:selection?.corners??[h.index],barycentric:selection?.barycentric??[1],
    normal:new Vector3(),anchor:new Vector3(),weights:new Float32Array(shell.count)
  }
  const n=interpolate(grip.normal,normal,grip).normalize()
  const anchor=interpolate(grip.anchor,origin,grip)
  if(selection?.dragNormal){
    h.dragNormal=selection.dragNormal
    h.startAnchor=anchor.clone()
  }
  const y=h.region==='toe'?0:h.center.y
  const leg=grip.leg=smooth(.14,.22,y)
  const reach=Math.min(.125,h.radius)
  const maxPull=.03+.07*smooth(.04,.14,y)
  grip.limit=Math.min(maxPull,reach*1.25)
  const narrow=Math.min(reach,maxPull*1.25)
  h.radius=narrow+(reach-narrow)*leg
  const tip=Math.min(.004,Math.max(.001,h.radius*(.05+.2*leg)))
  const extent=Math.sqrt(h.radius*h.radius+tip*tip)-tip
  const allow=i=>(ref[3*i]>0)===(h.sign>0)&&(shell.cutDamage??attrs.damage)[i]<.999
  // Chords avoid creases where shortest paths meet around the instep.
  // Only use them inside the connected patch on this side of the body.
  const {ids,distance}=connectedPatch(shell,grip.corners,anchor,leg===1?h.radius:.24,origin,allow)
  const point=new Vector3()
  for(const i of ids){
    const d=leg===1?distance[i]:leg*distance[i]+(1-leg)*point.fromArray(origin,3*i).distanceTo(anchor)
    if(d>=h.radius)continue
    const rounded=Math.sqrt(d*d+tip*tip)-tip
    // Keep the far surface of a thin limb attached on compact avatars.
    const angle=n.dot(sample.fromArray(normal,3*i))
    grip.weights[i]=(1-rounded/extent)**2*smooth(-.4,0,angle)
  }
  grip.ids=ids.filter(i=>grip.weights[i]>0)
  grip.gradient=pullGradient(shell,grip.ids,grip.weights)
  grip.lateral=grip.gradient>0?.85/grip.gradient:grip.limit
  grip.influence=grip.corners.reduce((v,i,j)=>v+grip.weights[i]*grip.barycentric[j],0)
  return h
}

export function gripWeight(h,i){return h.grip.weights[i]}

// The orientation of the tessellation alternates along the shin. On a
// stretched patch that bias reads as horizontal bands in the transmission.
// Filter only the two shading signals on lifted, connected stitches.
export function smoothGripStrain(shell,handles){
  const {lift,strain,knitMagnitude}=shell.attrs
  const damage=shell.cutDamage??shell.attrs.damage
  for(const {grip} of handles){
    if(!grip)continue
    const {ids}=grip,{offsets,neighbors}=stitches(shell)
    const tmp=grip.shading??=new Float32Array(2*ids.length)
    for(let pass=0;pass<3;pass++){
      for(let k=0;k<ids.length;k++){
        const i=ids[k]
        if(lift[i]<=.00001||damage[i]>=.999)continue
        let sum=0,abs=0,count=0
        for(let e=offsets[i];e<offsets[i+1];e++){
          const j=neighbors[e]
          if(damage[j]>=.999)continue
          sum+=strain[j];abs+=knitMagnitude[j];count++
        }
        tmp[2*k]=count?.2*strain[i]+.8*sum/count:strain[i]
        tmp[2*k+1]=count?.2*knitMagnitude[i]+.8*abs/count:knitMagnitude[i]
      }
      for(let k=0;k<ids.length;k++){
        const i=ids[k]
        if(lift[i]<=.00001||damage[i]>=.999)continue
        strain[i]=tmp[2*k];knitMagnitude[i]=tmp[2*k+1]
      }
    }
  }
}

const target=new Vector3(),error=new Vector3()
const up=new Vector3(0,1,0),forward=new Vector3(0,0,1),side=new Vector3(),across=new Vector3()

// Shake only the stretched knit. Feeding it into the spring or skin load
// leaves an impulse when a tear finishes, the user lets go, or a pin is set.
function tearShake(h){
  const {progress,elapsed,delta,lift,grip}=h
  if(progress<=.45||lift<1e-6||grip.influence<=1e-6){
    h.shake?.setScalar(0)
    return
  }
  const direction=target.copy(delta).divideScalar(lift)
  side.crossVectors(direction,Math.abs(direction.y)<.95?up:forward).normalize()
  across.crossVectors(side,direction)
  const phase=elapsed*2*Math.PI
  const tremble=.0018*smooth(.45,.9,progress)
  const shake=h.shake??=new Vector3()
  shake.copy(direction).multiplyScalar(.003*smooth(.72,1,progress))
    .addScaledVector(side,tremble*Math.sin(11*phase))
    .addScaledVector(across,tremble*.65*Math.sin(7*phase))
    .divideScalar(grip.influence)
}

export function advanceGrip(shell,h,d,physical,dt,held){
  const {grip,velocity,delta}=h,active=held&&grip.ids.length>0
  const n=interpolate(grip.normal,shell.normal,grip).normalize()
  interpolate(grip.anchor,shell.origin,grip)
  dt=clamp(dt,0,.05)
  target.copy(h.goal)
  if(!active)target.set(0,0,0)
  else if(h.startAnchor){
    // A moving leg changes the projected target between pointer events.
    // Leave a stationary click unloaded through the animation.
    const weight=smooth(.001,.006,target.length())
    error.subVectors(h.startAnchor,grip.anchor)
    error.addScaledVector(h.dragNormal,-error.dot(h.dragNormal))
    target.addScaledVector(error,weight)
  }
  const normalTravel=target.dot(n),outward=Math.max(normalTravel,0)
  target.addScaledVector(n,-normalTravel)
  const lateral=target.length()
  // Base the hold on the user's request before compression. Calibrate
  // Break at length (hypotenuse / rest) so 190% starts at 115% of the
  // visual limit and continues down to 105% as in StockingMousePull.
  const strain=Math.sqrt(((d.threshold*.01)**2-1)/(1.9**2-1))
  const threshold=grip.limit*strain*(h.progress>0?1.05:1.15)
  h.elapsed=active&&d.enabled&&Math.hypot(lateral,outward)>=threshold?(h.elapsed??0)+dt:0
  h.progress=Math.min(1,Math.round(1e9*h.elapsed/(d.hold??damageHold.default))/1e9)

  const compression=lateral*grip.gradient
  if(compression>.55){
    const excess=compression-.55
    target.multiplyScalar((.55+.3*excess/(.3+excess))/compression)
  }
  const lift=Math.min(lateral*.35,grip.limit*.4)
  target.addScaledVector(n,outward+lift).clampLength(0,grip.limit)

  // Semi-implicit spring at up to 1/240 s per step. Nylon preserves
  // Girl_P's 5 Hz / .65 follow and 11 Hz / .85 release exactly.
  const mass=clamp(physical.weight/32,.5,4)
  const stiffness=.75+(physical.warp+physical.weft)/308
  const omega=2*Math.PI*(active?5:11)*Math.sqrt(stiffness/mass)
  const damping=(active?.65:.85)+.004*(physical.damping-24)+.001*(physical.friction-38)
  const steps=Math.max(1,Math.ceil(dt*240)),t=dt/steps
  for(let j=0;j<steps;j++){
    error.subVectors(target,delta)
    velocity.multiplyScalar(1-2*damping*omega*t).addScaledVector(error,t*omega*omega)
    delta.addScaledVector(velocity,t).clampLength(0,grip.limit)
    const inward=delta.dot(n)
    if(inward<0){
      delta.addScaledVector(n,-inward)
      velocity.addScaledVector(n,-Math.min(0,velocity.dot(n)))
    }
  }
  if(!active&&delta.lengthSq()<=.00025**2&&velocity.lengthSq()<=.012**2){
    delta.setScalar(0);velocity.setScalar(0)
  }
  h.vector=delta.toArray(h.vector??[])
  h.lift=delta.length()
  tearShake(h)
  return h.progress
}

const support=new Vector3(),normal=new Vector3(),motion=new Vector3(),gather=new Vector3()
const direction=new Vector3(),scratch=[0,0,0]
// The caller multiplies this result by stitch weight and pin freedom.
// Return a reusable array, consumed immediately inside the vertex loop.
export function gripOffset(shell,h,i,gap){
  const {grip,lift}=h,k=3*i,w=grip.weights[i]
  normal.fromArray(shell.normal,k)
  motion.fromArray(h.vector)
  const outward=motion.dot(normal)
  if(grip.leg===1){
    motion.addScaledVector(normal,-Math.min(0,outward))
  }else{
    direction.copy(motion).divideScalar(lift)
    const c=clamp(4*outward/lift,0,1)
    const contact=c*c*c*(c*(6*c-15)+10)
    motion.multiplyScalar(contact+(1-contact)*grip.leg)
      .addScaledVector(normal,-grip.leg*Math.min(0,outward))
    if(w>.001&&contact>0){
      // Project into the pinch plane, gathering the foot by w³. Keep
      // gathering from pushing a stitch through its supporting surface.
      support.fromArray(shell.origin,k).addScaledVector(normal,gap)
      gather.subVectors(grip.anchor,support)
      gather.addScaledVector(direction,-gather.dot(direction))
      const amount=.85*(1-grip.leg)*Math.min(1,2*lift/h.radius)*w*w*contact
      const inward=-gather.dot(normal)
      motion.addScaledVector(gather,inward>0?Math.min(amount,Math.max(0,motion.dot(normal))/inward):amount)
    }
  }
  if(h.shake)motion.add(h.shake)
  return motion.toArray(scratch)
}
const bounds=new Box3()
function sweepBounds(shell,moving){
  bounds.makeEmpty()
  let reach=0
  for(const {grip,sign,shake} of moving){
    const margin=sign>0?shell.collision.left:shell.collision.right
    reach=Math.max(reach,grip.limit+margin+(shake?.length()??0))
    for(const i of grip.ids){
      normal.fromArray(shell.normal,3*i)
      support.fromArray(shell.origin,3*i)
      const gap=motion.fromArray(shell.attrs.position,3*i).sub(support).dot(normal)-shell.attrs.lift[i]
      bounds.expandByPoint(support.addScaledVector(normal,gap))
    }
  }
  return bounds.expandByScalar(reach)
}
// Resolve the combined displacement once per moving stitch. Shares the
// posed body tree with other clothes, including the opposite leg. Keep
// the neutral support and all input body buffers untouched.
export function resolveClearance(shell,frame,body,handles,moved=true,bandEnabled=false){
  const moving=handles.filter(h=>h.grip&&h.lift>1e-6)
  if(!moving.length)return
  const {attrs,origin,settings,collision}=shell
  const tree=gripCollider(body,frame,sweepBounds(shell,moving),shell)
  // When patches overlap, gather toward the nearer tip and give the
  // last (pinned) grip priority on equal weights.
  const owners=moving.length>1?new Map():null
  if(owners)for(const h of moving)for(const i of h.grip.ids){
    const prior=owners.get(i)
    if(!prior||gripWeight(h,i)>=gripWeight(prior,i))owners.set(i,h)
  }
  for(const h of moving){
    const grip=h.grip,limit=grip.limit+(h.shake?.length()??0)
    if(moved)interpolate(grip.anchor,origin,grip)
    const margin=h.sign>0?collision.left:collision.right
    for(const i of grip.ids){
      if(owners&&owners.get(i)!==h)continue
      const k=3*i
      normal.fromArray(shell.normal,k)
      support.fromArray(origin,k)
      motion.fromArray(attrs.position,k).sub(support)
      const gap=motion.dot(normal)-attrs.lift[i]
      support.addScaledVector(normal,gap)
      motion.addScaledVector(normal,-gap)
      const travel=motion.length()
      if(travel<1e-6)continue
      motion.clampLength(0,limit)
      if(tree){
        let fraction=tree.sweep(support.x,support.y,support.z,motion.x,motion.y,motion.z,margin,normal)
        // Recheck the corrected segment against the whole local collider.
        // A near-tangent contact should never pin one corner of a triangle.
        for(let pass=0;tree.slide>0&&pass<3;pass++){
          motion.addScaledVector(normal,tree.slide).clampLength(0,limit)
          fraction=tree.sweep(support.x,support.y,support.z,motion.x,motion.y,motion.z,margin,pass<2?normal:null)
        }
        motion.multiplyScalar(fraction)
        // The segment may end just short of a surface or graze an edge.
        const x=support.x+motion.x,y=support.y+motion.y,z=support.z+motion.z
        if(tree.closest(x,y,z,margin)){
          const separation=tree.nx*tree.dx+tree.ny*tree.dy+tree.nz*tree.dz
          // At a shared edge both incident faces give the same closest
          // point but different normals. Follow the separation vector on
          // the outside and use the face normal to recover penetration.
          if(separation>1e-10){
            const push=margin/Math.sqrt(tree.dx**2+tree.dy**2+tree.dz**2)-1
            motion.x+=tree.dx*push;motion.y+=tree.dy*push;motion.z+=tree.dz*push
          }else{
            const push=margin-separation
            motion.x+=tree.nx*push;motion.y+=tree.ny*push;motion.z+=tree.nz*push
          }
          motion.addScaledVector(normal,-Math.min(0,motion.dot(normal))).clampLength(0,limit)
        }
      }
      const lift=attrs.lift[i]=Math.max(0,motion.dot(normal))
      const banded=settings.width>0&&shell.h[i]>=settings.edge-settings.width
      attrs.contact[i]=(1-attrs.damage[i])*(1-smooth(.001,.007,gap+lift))*(bandEnabled&&banded?1:.18)
      support.add(motion)
      support.y=Math.max(0,support.y)
      support.toArray(attrs.position,k)
    }
  }
}
