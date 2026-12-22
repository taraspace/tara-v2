import {Box3,Group,Mesh,Sphere,Vector3,BufferAttribute,DynamicDrawUsage} from 'three'
import {clamp,smooth,normals} from '../math/mesh.js'
import {bandEdge,bandCoordinate} from './contact.js'
import {buildShell,shellSettings} from './fitted-shell.js'
import {toeEnvelope} from './toe-envelope.js'
import {stockingClearance} from './wardrobe.js'
import {ankleStrain} from './ankle-strain.js'
import {makeBow} from './fitted-bow.js'
import {supportsTool} from './definitions.js'
import {bindPullContour} from './pull-contour.js'
import {bindTears} from './tear-render.js'
import {knitSurface} from './knit-surface.js'
import {sampleTear} from './tear-pattern.js'
import {tearValue} from './knit-damage.js'
import {enrichPick,prepareGrip,advanceGrip,gripWeight,gripOffset,resolveClearance,smoothGripStrain} from './fitted-grip.js'
import {releaseGripCollider} from './cloth-contact.js'
import {garmentUniforms,createGarmentMaterial,updateGarmentMaterial,syncKnitShadow,disposeKnitShadow} from './shader.js'

const vec=()=>new Vector3()
const asPoint=(dst,p)=>p.isVector3?dst.copy(p):dst.fromArray(p)
const sideName=sign=>sign>0?'l':'r'
const distance2=(a,b,c)=>a*a+b*b+c*c
const pointDistance=(p,k,x,y,z)=>distance2(p[k]-x,p[k+1]-y,p[k+2]-z)
const dist=(p,i,j)=>distance2(p[i]-p[j],p[i+1]-p[j+1],p[i+2]-p[j+2])
const influence=(d,r)=>d<r*r?(1-d/(r*r))**3:0
// A side pull on the narrow ankle should leave the opposite side in
// contact. Taper the transverse reach while keeping the long vertical fan.
function pullWeight(action,x,y,z){
  const r=action.center
  const d=distance2((r.x-x)*action.transverse,r.y-y,(r.z-z)*action.transverse)
  const w=influence(d,action.radius)
  if(!w||!action.ankle)return w
  // A small pinch has a rounded tip, then nearly straight taut sides.
  const t=(Math.sqrt(d/(action.radius*action.radius)+.0016)-.04)/(Math.sqrt(1.0016)-.04)
  const pinch=(1-t)**2*(1+.28*t)*(1-t*t)
  return w+(pinch-w)*action.ankle
}

// Garment state is stored in neutral millimetre-scale coordinates. This
// survives a changing skin subdivision as the cuff or another contact moves.
function nearest(shell,point){
  const {ref,count}=shell
  let best=Infinity,id=0
  for(let i=0;i<count;i++){
    const d=pointDistance(ref,i*3,point.x,point.y,point.z)
    if(d<best){id=i;best=d}
  }
  return id
}

function setShading(shell,changed){
  const {geometry,attrs,wrap}=shell
  const indices=geometry.index.array
  if(changed){
    const {restFaces,baseVertex}=shell
    const d=shell.cutDamage??attrs.damage
    for(let i=0;i<indices.length;i+=3){
      const a=restFaces[i],b=restFaces[i+1],c=restFaces[i+2]
      const torn=Math.min(d[baseVertex[a]],d[baseVertex[b]],d[baseVertex[c]])>=.999
      indices[i]=a;indices[i+1]=torn?a:b;indices[i+2]=torn?a:c
    }
    geometry.index.needsUpdate=true
  }
  for(const [a,b] of wrap){
    for(let j=0;j<3;j++)attrs.position[3*b+j]=attrs.position[3*a+j]
    if(attrs.waleStrain){
      attrs.waleStrain[b]=attrs.waleStrain[a]
      attrs.knitMagnitude[b]=attrs.knitMagnitude[a]
    }
    for(const key of ['strain','damage','contact','lift'])attrs[key][b]=attrs[key][a]
  }
  normals(attrs.position,indices,attrs.normal)
  for(const [a,b] of wrap){
    let len=0
    for(let j=0;j<3;j++){
      const n=attrs.normal[3*a+j]+=attrs.normal[3*b+j]
      len+=n*n
    }
    const w=1/(Math.sqrt(len)||1)
    for(let j=0;j<3;j++)attrs.normal[3*b+j]=attrs.normal[3*a+j]*=w
  }
  shell.blendJunction(attrs.normal)
  for(const key in attrs)if(key!=='uv')geometry.attributes[key].needsUpdate=true
  // Positions are already tightly packed. One pass provides the exact box
  // and a conservative sphere for culling and the pointer ray.
  geometry.boundingBox??=new Box3()
  geometry.boundingSphere??=new Sphere()
  geometry.boundingBox.setFromArray(attrs.position).getBoundingSphere(geometry.boundingSphere)
}

// Compare directional edge lengths on the actual draped shell to their lengths
// on the fitted body at rest. Sampling all incident edges avoids the single
// unstable principal direction of tiny triangles clipped at a band boundary.
function strainField(shell,base,stretch,bandRatio){
  const {restFaces,baseVertex,attrs:{strain,position,knitMagnitude},count,samples,part,h,settings}=shell
  const damage=shell.cutDamage??shell.attrs.damage
  strain.fill(0);samples.fill(0);knitMagnitude?.fill(0)
  // Both incident faces sample the same physical edge. Weld the seam
  // once and preserve the original face weights at boundaries and cuffs.
  if(!settings.ribbon&&shell.edges?.base!==base){
    const n=restFaces.length,head=new Int32Array(count),next=new Int32Array(n)
    const edges=shell.edges={base,a:new Uint32Array(n),b:new Uint32Array(n),
      reciprocal:new Float64Array(n),weight:new Uint8Array(n),length:0}
    for(let j=0;j<n;j+=3)for(let e=0;e<3;e++){
      const x=baseVertex[restFaces[j+e]],y=baseVertex[restFaces[j+(e+1)%3]]
      const a=Math.min(x,y),b=Math.max(x,y)
      let index=head[a]-1
      while(index>=0&&edges.b[index]!==b)index=next[index]-1
      if(index>=0){edges.weight[index]++;continue}
      const neutral=dist(base,3*a,3*b)
      if(neutral<1e-6)continue
      const i=edges.length++
      edges.a[i]=a;edges.b[i]=b;edges.reciprocal[i]=1/neutral;edges.weight[i]=1
      next[i]=head[a];head[a]=i+1
    }
  }
  if(shell.edges){
    const {a,b,reciprocal,weight,length}=shell.edges
    const band=settings.edge-settings.width
    for(let i=0;i<length;i++){
      const x=a[i],y=b[i]
      if(damage[x]>=.999||damage[y]>=.999)continue
      const ratio=clamp(Math.sqrt(dist(position,3*x,3*y)*reciprocal[i]),.3,4),w=weight[i]
      strain[x]+=w*ratio;strain[y]+=w*ratio
      const rest=Math.abs(ratio*stretch-1)*w
      knitMagnitude[x]+=settings.width&&part[x]===0&&h[x]>band?w*Math.abs(ratio*bandRatio-1):rest
      knitMagnitude[y]+=settings.width&&part[y]===0&&h[y]>band?w*Math.abs(ratio*bandRatio-1):rest
      samples[x]+=w;samples[y]+=w
    }
  }else for(let j=0;j<restFaces.length;j+=3){
    for(let e=0;e<3;e++){
      const a=baseVertex[restFaces[j+e]],b=baseVertex[restFaces[j+(e+1)%3]]
      const neutral=dist(base,3*a,3*b)
      if(neutral<1e-6)continue
      const ratio=clamp(Math.sqrt(dist(position,3*a,3*b)/neutral),.3,4)
      strain[a]+=ratio;strain[b]+=ratio
      samples[a]++;samples[b]++
    }
  }
  for(let i=0;i<count;i++){
    const ratio=settings.width&&part[i]===0&&h[i]>settings.edge-settings.width?bandRatio:stretch
    if(!samples[i])continue
    const mean=strain[i]/samples[i]*ratio-1
    strain[i]=clamp(mean,-.8,4)
    if(knitMagnitude)knitMagnitude[i]=Math.max(Math.abs(strain[i]),
      knitMagnitude[i]/samples[i]-Math.abs(mean-strain[i]))
  }
}

function axisFor(body,frame,sign,out){
  const suffix='_'+sideName(sign)
  const hip=body.jointNames?.indexOf('thigh'+suffix)
  const knee=body.jointNames?.indexOf('calf'+suffix)
  if(hip>=0&&knee>=0&&frame.joints){
    out.fromArray(frame.joints,knee*3).sub(vec().fromArray(frame.joints,hip*3)).normalize()
  }else out.set(0,-1,0)
  return out
}

// The editor submits fitted layers from the skin out. Preserve a separate
// clearance on each leg, including for two otherwise identical copies. Only
// surfaces whose height ranges overlap can push the next layer outward.
function stack(shell,layers,fit){
  const {settings,collision}=shell
  const {side,edge,width,ribbon,tilt}=settings
  const pad=Math.abs(Math.tan(tilt*Math.PI/180))*.14
  const top=edge+pad,bottom=ribbon?edge-width-pad:0
  const initial=Math.max(.2,fit.offset)*.001+(ribbon?.0007:0)
  let left=side==='right'?0:initial,right=side==='left'?0:initial
  for(const surface of layers){
    if(surface.top==null||surface.top<bottom||surface.bottom>top)continue
    const extra=Math.max(.00068,Math.min(.004,surface.thickness*.5))
    if(left&&surface.left)left=Math.max(left,surface.left+extra)
    if(right&&surface.right)right=Math.max(right,surface.right+extra)
  }
  Object.assign(collision,{top,bottom,left,right})
}

// Ambient occlusion between fitted layers. Evaluate against the current
// posed tie, not the camera or a painted shadow. A strip farther from the
// leg occludes less light. The directional shadow comes from the studio.
function shadeUnderTie(layer,bow,settings,item,apposition){
  const {attrs:{position:p,occlusion},ref,count,wrap,geometry}=layer
  const {edge,width,tilt}=settings
  const {sign,mesh,samples}=bow,strip=mesh.geometry.attributes.position.array
  const {scale}=item.regions.bow.fit
  const {band,tails,bow:knot}=item.regions
  const middle=edge-width*.5
  const shade=band.material.opacity*(1-smooth(1,6,item.regions.whole.fit.offset))
  // Reject points outside the union's bounds before testing individual
  // samples. The old sphere covered most of the thigh for long tails.
  let x0=Infinity,y0=Infinity,z0=Infinity,x1=-Infinity,y1=-Infinity,z1=-Infinity
  for(const sample of samples){
    const j=sample.k,r=sample.radius*scale*.01*1.65
    sample.range2=r*r
    sample.opacity=(sample.tail?tails:knot).material.opacity
    x0=Math.min(x0,strip[j]-r);x1=Math.max(x1,strip[j]+r)
    y0=Math.min(y0,strip[j+1]-r);y1=Math.max(y1,strip[j+1]+r)
    z0=Math.min(z0,strip[j+2]-r);z1=Math.max(z1,strip[j+2]+r)
  }
  for(let i=0,k=0;i<count;i++,k+=3){
    const x=ref[k],y=ref[k+1],z=ref[k+2]
    if(x*sign<=0)continue
    const dist=Math.abs(bandCoordinate(x,y,z,tilt)-middle)-width*.5
    let a=0
    if(dist<.016)a=.62*shade*apposition(sideName(sign),x,y,z)*Math.exp(-Math.max(0,dist)*214)
    const px=p[k],py=p[k+1],pz=p[k+2]
    if(px>x0&&px<x1&&py>y0&&py<y1&&pz>z0&&pz<z1){
      let sum=0
      for(const sample of samples){
        const j=sample.k
        const d=distance2(px-strip[j],py-strip[j+1],pz-strip[j+2])
        if(d<sample.range2)sum+=sample.opacity*(1-d/sample.range2)**3
      }
      a=Math.max(a,.88*sum/(1.45+sum))
    }
    if(a>occlusion[i])occlusion[i]=a
  }
  for(const [i,j] of wrap)occlusion[j]=occlusion[i]
  geometry.attributes.occlusion.needsUpdate=true
  layer.shaded=true
}

export function createFitted(body,initial,options={}){
  const group=new Group(),bows=[],pins=[],handles=[]
  const knit=initial.type==='stocking'?knitSurface():null
  let session=knit?.test,ruptured=false,gripId=0
  const target=vec(),axis=vec(),offset=vec(),push=vec(),n=vec()
  let item=initial,shell,mesh,frame,patch,key,held,dirty=true,disposed=false
  let side=initial.side==='right'?-1:1,slider
  function clear(keepMaterials=false){
    if(mesh){
      if(knit){bindPullContour(mesh,shell,[],garmentUniforms);disposeKnitShadow(mesh)}
      mesh.geometry.dispose()
      if(!keepMaterials)for(const mat of mesh.material)mat.dispose()
      mesh.removeFromParent()
    }
    mesh=null
  }
  function build(shape){
    patch=frame.refinement
    shell=buildShell(body,patch,shape)
    // A new pressure patch changes the mesh, not the knit shaders,
    // textures or live tear atlas. Keep them when the groups still match.
    const reuse=mesh&&mesh.material.length===shell.keys.length&&
      shell.keys.every((name,i)=>mesh.material[i].name===name)?mesh.material:null
    clear(!!reuse)
    shell.samples=new Uint8Array(shell.count)
    if(knit){
      shell.attrs.knitMagnitude=new Float32Array(shell.baseVertex.length)
      shell.geometry.setAttribute('knitMagnitude',new BufferAttribute(shell.attrs.knitMagnitude,1).setUsage(DynamicDrawUsage))
    }
    shell.collision={positions:shell.attrs.position,indices:knit?shell.restFaces:shell.geometry.index.array,thickness:item.regions.whole.physical.thickness*.001}
    if(!shape.ribbon)shell.collision.shade=(...args)=>shadeUnderTie(shell,...args)
    const materials=reuse??shell.keys.map(region=>createGarmentMaterial(item.regions[region].material,{...options,region,type:item.type}))
    mesh=new Mesh(shell.geometry,materials)
    if(knit)Object.defineProperties(mesh,{knitShell:{value:shell},knitItem:{get:()=>item}})
    mesh.name=item.name
    mesh.renderOrder=shape.ribbon?3:2
    mesh.castShadow=shape.ribbon
    mesh.receiveShadow=true
    group.add(mesh)
    for(const drag of [...handles,...pins])drag.index=nearest(shell,drag.center)
    for(const bow of bows)bow.mesh.removeFromParent()
    if(bows.length&&bows[0].fan!==!!item.regions.bow?.fit.fan){
      for(const old of bows.splice(0))old.dispose()
    }
    if(shape.ribbon){
      for(const sign of [1,-1]){
        if(sign>0?shape.side==='right':shape.side==='left')continue
        let bow=bows.find(b=>b.sign===sign)
        if(!bow){bow=makeBow(sign,item,options);bows.push(bow)}
        group.add(bow.mesh)
      }
    }
    dirty=true
  }
  function resolveIndex(input){
    if(typeof input==='number')return shell.baseVertex[input]??0
    if(input?.index!=null&&!input.face)return shell.baseVertex[input.index]??0
    return pick(input)?.index??0
  }
  function pick(hit){
    if(!shell||!hit)return
    const bow=bows.find(b=>hit.object===b.mesh)
    if(bow){
      side=bow.sign
      return {region:hit.face?.materialIndex===1?'tails':'bow',side:sideName(side),index:bow.id}
    }
    const {face}=hit
    if(!face||hit.object&&hit.object!==mesh&&hit.object!==knit?.repairMesh(mesh))return
    let id=face.a
    const v=hit.point&&group.worldToLocal(hit.point.clone())
    if(v){
      const p=shell.attrs.position
      let d=Infinity
      for(const q of [face.a,face.b,face.c]){
        const r=pointDistance(p,q*3,v.x,v.y,v.z)
        if(r<d){id=q;d=r}
      }
    }
    const index=shell.baseVertex[id]
    side=shell.ref[index*3]>0?1:-1
    slider=null
    const pick={region:shell.keys[face.materialIndex??0],side:sideName(side),index}
    return knit&&v?enrichPick(shell,face,v,pick):pick
  }
  function isOpen(pick){
    if(!knit||!pick?.center)return false
    const {x,y,z}=pick.center
    const tap={}
    return knit.runs.some(run=>run.pattern?run.vertices.has(pick.index)&&sampleTear(tap,run,x,y,z)&&tap.cut>=.94:
      tearValue(run,x,y,z,pick.index)>=.8)
  }
  function handle(input){
    const index=resolveIndex(input)
    const center=input?.center?.clone()??vec().fromArray(shell.ref,3*index)
    let near=Infinity
    for(const pin of pins)near=Math.min(near,pin.center.distanceTo(center))
    const ankle=item.type==='stocking'?smooth(.03,.07,center.y)*(1-smooth(.125,.21,center.y)):0
    return {id:++gripId,index,center,ankle,transverse:1+.55*ankle,goal:vec(),delta:vec(),velocity:vec(),radius:clamp(near,.016,knit&&item.damageProfile==='staged'?.125:.118),
      sign:Math.sign(center.x),stress:0,lift:0,region:input?.region??shell.keys[shell.part[index]]}
  }
  function pull(input,xyz){
    if(!shell||ruptured||knit&&(!session||knit.suspended))return
    if(!held){
      if(isOpen(input))return
      held=handle(input)
      held.start=input?.start?.clone()??vec().fromArray(shell.attrs.position,3*held.index)
      if(item.damageProfile==='staged')prepareGrip(shell,held,input)
      handles.push(held)
    }
    asPoint(held.goal,xyz).sub(held.start)
    if(!held.grip)held.goal.clampLength(0,.26)
  }
  function release(cancelled=false){
    if(held?.grip){
      if(!cancelled&&held.progress>=.615)dirty=knit.tear(held,(held.progress-.45)/.55)||dirty
      dirty=knit.showProgress(null,0)||dirty
    }
    ruptured=false
    if(held)held.goal.set(0,0,0)
    held=null
    slider=null
  }
  function pin(input,enabled){
    if(!shell||ruptured||knit&&(!session||knit.suspended))return false
    dirty=true
    const h=handle(input)
    const known=pins.findIndex(x=>x.center.distanceToSquared(h.center)<.012**2)
    if(known!==-1&&enabled!==true){pins.splice(known,1);return false}
    if(known!==-1||enabled===false)return known!==-1
    if(isOpen(input))return false
    if(held&&held.center.distanceTo(h.center)<.015){
      if(held.grip){
        h.grip=held.grip;h.radius=held.radius;h.start=held.start
        knit.showProgress(null,0)
      }
      h.delta.copy(held.delta);h.lift=held.lift;h.vector=held.vector?.slice()
      handles.splice(handles.indexOf(held),1)
      held=null
    }
    pins.push(h)
    return true
  }
  // A hole can consume the stitch a test pin was attached to. Release it
  // immediately so a hidden pin cannot block baking or carry tissue load.
  function releaseOpenPins(){
    for(let i=pins.length-1;i>=0;i--)if(isOpen(pins[i]))pins.splice(i,1)
  }
  function tear(input){
    if(!shell||!knit||!session)return false
    const changed=knit.tear(handle(input))
    if(changed)releaseOpenPins()
    dirty=dirty||changed
    return changed
  }
  function advanceStaged(h,dt,region){
    const damage=region.damage.enabled&&!supportsTool(item,'tear',h.region)?{...region.damage,enabled:false}:region.damage
    const progress=advanceGrip(shell,h,damage,region.physical,dt,h===held)
    if(h!==held)return
    if(progress>=1){
      const opened=knit.tear(h)
      if(opened)releaseOpenPins()
      dirty=knit.showProgress(null,0)||opened||dirty
      // Consume the pointer until up even if authoring hit a limit.
      h.goal.set(0,0,0)
      held=null;ruptured=true
      session?.onRupture?.(opened)
    }else dirty=knit.showProgress(h,progress)||dirty
  }
  function advance(dt){
    for(let j=handles.length-1;j>=0;j--){
      const h=handles[j],physical=item.regions[h.region].physical
      if(h.grip){
        advanceStaged(h,dt,item.regions[h.region])
        if(h!==held&&h.delta.lengthSq()<1e-9&&h.velocity.lengthSq()<1e-6)handles.splice(j,1)
        continue
      }
      const mass=clamp(physical.weight/80,.45,3)
      const freq=(28+(physical.warp+physical.weft)*.06)/Math.sqrt(mass)
      const damping=9+.35*physical.damping+.08*physical.friction
      const steps=Math.ceil(dt*180)
      for(let k=0;k<steps;k++){
        const t=dt/steps
        offset.subVectors(h.goal,h.delta)
        h.velocity.addScaledVector(offset,t*freq*freq).multiplyScalar(Math.exp(-damping*t))
        h.delta.addScaledVector(h.velocity,t).clampLength(0,.265)
      }
      if(h!==held&&h.delta.lengthSq()<1e-9&&h.velocity.lengthSq()<1e-6){
        handles.splice(j,1);continue
      }
      const normal=n.fromArray(shell.normal,h.index*3)
      const projected=h.delta.dot(normal)
      const tangent=Math.sqrt(Math.max(0,h.delta.lengthSq()-projected*projected))
      // Dragging across the screen at the front of the leg also lifts the
      // pinch. Direct inward motion instead leaves it against the skin.
      h.lift=Math.max(0,projected)+.75*tangent
      h.vector=push.copy(h.delta).addScaledVector(normal,-projected)
        .multiplyScalar(.55).addScaledVector(normal,h.lift).toArray(h.vector??[])
      if(held!==h||item.type==='ribbon')continue
      const region=item.regions[h.region],d=region.damage
      if(!d.enabled)continue
      const ratio=Math.sqrt(1+(h.lift/(.34*h.radius))**2)
      const over=Math.max(0,ratio/(d.threshold*.01)-1)
      if(over>0)h.stress+=dt*d.rate*over
      if(h.stress>=1){
        tear(h)
        h.stress=0
      }
    }
  }
  // A pinned sample is a positional constraint even when pulling directly
  // beside it. Keep the kinematic target and feather neighboring stitches.
  function freedom(action,x,y,z){
    if(!pins.length||pins.includes(action))return 1
    let a=1
    for(const {center} of pins)a=Math.min(a,smooth(0,.014**2,distance2(center.x-x,center.y-y,center.z-z)))
    return a
  }
  function apposition(which,x,y,z){
    let gap=0
    for(const list of [handles,pins])for(const h of list){
      if(which!==sideName(h.sign))continue
      gap+=h.lift*pullWeight(h,x,y,z)*freedom(h,x,y,z)
    }
    return 1-smooth(.0003,.0065,gap)
  }
  function contact(which,anchor){
    const x=anchor.x??anchor[0],y=anchor.y??anchor[1],z=anchor.z??anchor[2]
    let value=apposition(which,x,y,z)
    if(knit)for(const r of knit.runs)if(r.kind!=='run')value=Math.min(value,1-tearValue(r,x,y,z))
    return value
  }
  function contactAtHole(tear,anchor){
    if(tear.kind==='run')return 0
    const x=anchor.x??anchor[0],y=anchor.y??anchor[1],z=anchor.z??anchor[2]
    const inside=smooth(.42,1,tearValue(tear,x,y,z))
    const close=1-smooth(1,5,item.regions.whole.fit.offset)
    return inside*close*apposition(tear.side,x,y,z)
  }
  function slide(xyz,pose=frame){
    const fit=item.regions.band.fit
    asPoint(target,xyz)
    if(!slider){
      const normal=axisFor(body,pose,side,axis)
      const center=vec(),p=shell.origin
      let total=0,derivative=0,weight=0
      for(let i=0;i<shell.count;i++){
        if(shell.ref[3*i]*side<0||shell.h[i]>shell.settings.edge||shell.h[i]<shell.settings.edge-shell.settings.width)continue
        center.add(offset.fromArray(p,i*3));total++
      }
      if(!total)return fit.height
      center.multiplyScalar(1/total)
      const mid=bandEdge(fit.height)-item.regions.band.contact.width*.0005
      for(let i=0;i<shell.count;i++){
        if(shell.ref[3*i]*side<0)continue
        const t=shell.h[i]-mid
        derivative-=t*offset.fromArray(p,3*i).sub(center).dot(normal);weight+=t*t
      }
      slider={origin:center,axis:normal.clone(),height:fit.height,scale:clamp(derivative/(weight||1),.7,1.3)}
    }
    const grip=item.regions.band.contact.grip*.01
    const delta=target.sub(slider.origin).dot(slider.axis)
    return clamp(slider.height-delta*(1-.35*grip)/(.00128*slider.scale),0,100)
  }
  function update(source,next=item,seconds=0,diagnostic='',layers=[]){
    if(disposed)return
    frame=source;item=next
    group.name=item.name
    group.visible=item.visible!==false
    if(!group.visible)return
    const shape=shellSettings(item),signature=JSON.stringify([shape,!!item.regions.bow?.fit.fan,!!frame.seated,!!frame.rightToe])
    const rebuild=!shell||patch!==frame.refinement||key!==signature
    if(rebuild){
      if(knit&&key&&key!==signature)stopInteraction()
      key=signature
      build(shape)
    }
    if(knit?.sync(shell,item,session))dirty=true
    const {ref,origin,normal,h,count,attrs,tip,keys}=shell
    mesh.name=item.name
    mesh.renderOrder=2+layers.length
    for(let i=0;i<keys.length;i++){
      const region=keys[i]
      updateGarmentMaterial(mesh.material[i],item.regions[region].material,{...options,type:item.type,region,diagnostic,legOpacity:item.regions.leg?.material.opacity})
    }
    const dt=clamp(seconds||0,0,.05)
    // A clip can enable toe relaxation without changing seam topology.
    // Keep the mesh, pin state and damage intact when the mode changes.
    const bridge=!shape.ribbon&&!!(options.movingToeCap||frame.seated||frame.rightToe||frame.airToes)
    if(!shell.base||shell.rest!==frame.restPositions||bridge!==!!shell.caps){
      dirty=true
      if(bridge)shell.caps??=[toeEnvelope(body,shell,-1),toeEnvelope(body,shell,1)]
      else shell.caps=undefined
      shell.rest=frame.restPositions
      shell.base=shell.fitRest(shell.rest)
      if(shell.caps&&shell.rest)for(const cap of shell.caps)cap?.(shell.rest,stockingClearance*.001,shell.base)
      if(!shape.ribbon)shell.updateAnkle=ankleStrain(shell,shell.base)
    }
    const whole=item.regions.whole.fit,band=item.regions.band.contact
    shell.collision.thickness=item.regions.whole.physical.thickness*.001
    stack(shell,layers,whole)
    const {left,right}=shell.collision
    const change=[left,right,whole.stretch,whole.offset,band.enabled,band.ratio,...keys.map(k=>item.regions[k].damage.enabled)].join('/')
    if(change!==shell.lastFit){shell.lastFit=change;dirty=true}
    const moved=shell.moved(frame)
    if(moved)shell.project(frame)
    if(rebuild)for(const grab of [...handles,...pins])if(grab.grip)prepareGrip(shell,grab)
    if(knit)syncKnitShadow(mesh,!!shell.lifted)
    if(shell.shaded){
      attrs.occlusion.fill(0)
      shell.geometry.attributes.occlusion.needsUpdate=true
      shell.shaded=false
    }
    const bowUpdate=()=>{
      for(const bow of bows)if(bow.mesh.parent){
        bow.update(shell,item,frame,dt,diagnostic,axisFor(body,frame,bow.sign,axis))
        if(bow.mesh.visible)for(const layer of layers)layer.shade?.(bow,shape,item,apposition)
      }
    }
    if(!moved&&!dirty&&!handles.length){bowUpdate();return}
    advance(dt)
    if(knit)bindTears(mesh.material,knit.runs,options.refresh,mesh)
    const handleList=pins.length?[...handles,...pins]:handles
    for(let i=0;i<count;i++){
      const k=i*3,x=ref[k],y=ref[k+1],z=ref[k+2]
      const banded=shape.width>0&&h[i]>=shape.edge-shape.width
      const trim=banded?Math.min(Math.abs(shape.edge-h[i]),Math.abs(h[i]-shape.edge+shape.width)):1
      // The heel and ankle already follow the posed skin. Only the toe
      // bridge needs a separate margin as the digits move underneath it.
      const gap=(x>0?left:right)+tip[i]+(banded?.00018+.00032*(1-smooth(.0005,.0028,trim)):0)
      let dx=0,dy=0,dz=0
      for(const action of handleList){
        if(!action.lift||(x>0)!==(action.sign>0))continue
        const factor=(action.grip?gripWeight(action,i):pullWeight(action,x,y,z))*freedom(action,x,y,z)
        if(factor===0)continue
        const v=action.grip?gripOffset(shell,action,i,gap):action.vector
        if(v){dx+=v[0]*factor;dy+=v[1]*factor;dz+=v[2]*factor}
        else {dx+=normal[k]*action.lift*factor;dy+=normal[k+1]*action.lift*factor;dz+=normal[k+2]*action.lift*factor}
      }
      const damage=attrs.damage[i]
      const dot=normal[k]*dx+normal[k+1]*dy+normal[k+2]*dz
      const lift=Math.max(0,dot)
      const sep=gap+Math.max(0,-dot)
      attrs.position[k]=origin[k]+normal[k]*sep+dx
      attrs.position[k+1]=Math.max(0,origin[k+1]+normal[k+1]*sep+dy)
      attrs.position[k+2]=origin[k+2]+normal[k+2]*sep+dz
      attrs.lift[i]=lift
      attrs.contact[i]=(1-damage)*(1-smooth(.001,.007,gap+lift))*(banded&&band.enabled?1:.18)
    }
    if(handleList.some(h=>h.grip))resolveClearance(shell,frame,body,handleList,moved,band.enabled)
    else if(knit)releaseGripCollider(shell)
    if(knit){
      const lifted=handleList.length>0&&attrs.lift.some(value=>value>.001)
      if(lifted!==shell.lifted)syncKnitShadow(mesh,lifted)
      shell.lifted=lifted
    }
    if(shell.caps){
      // Keep each toe bridge attached while a different region is held.
      // Only yield to grips that reach the bridge on this foot.
      for(const sign of [-1,1]){
        if(handleList.some(h=>h.sign===sign&&h.center.y-h.radius<.097&&h.center.z+h.radius>.089))continue
        shell.caps[sign<0?0:1]?.(frame.positions,sign<0?right:left)
      }
    }
    const ratio=band.enabled?100/Math.max(1,band.ratio):1
    strainField(shell,shell.base,whole.stretch*.01,ratio)
    if(shell.lifted)smoothGripStrain(shell,handleList)
    shell.updateAnkle?.(whole.stretch*.01)
    setShading(shell,dirty)
    if(knit)bindPullContour(mesh,shell,handleList,garmentUniforms)
    dirty=false
    bowUpdate()
  }
  function repair(pick){
    if(!knit||!session||!shell)return false
    const changed=knit.repair(pick)
    if(changed){dirty=true;if(held)held.stress=0}
    return changed
  }
  function stopInteraction(){
    release(true)
    handles.length=pins.length=0
    if(shell)releaseGripCollider(shell)
    dirty=true
  }
  function useTest(next){
    if(!knit||session===next)return
    stopInteraction()
    session=next
    if(shell)knit.sync(shell,item,session)
  }
  function reset(){
    stopInteraction()
    knit?.reset()
    for(const bow of bows)bow.reset()
  }
  function dispose(){
    stopInteraction();knit?.dispose();clear()
    for(const bow of bows)bow.dispose()
    group.clear();group.removeFromParent()
    disposed=true
  }
  return {group,update,pick,pull,release,slide,pin,contact,tear,repair,reset,dispose,
    pinIndices:()=>pins.map(p=>p.index),tearFields:()=>knit?.runs??[],contactAtHole,
    gripContacts(){
      const out=[]
      for(const h of held?[...pins,held]:pins)if(h.grip&&h.vector){
        const grip=item.regions[h.region].contact?.grip??item.regions.whole.contact?.grip??50
        out.push({id:h.id,center:h.center,side:sideName(h.sign),radius:h.grip?.24:h.radius,vector:h.vector,grip:grip*.01})
      }
      return out
    },
    useTest,stopInteraction,isOpen,canRepair:pick=>knit?.canRepair(pick),
    get shell(){return shell},
    get repairMesh(){return knit?.repairMesh(mesh)},
    get test(){return session},
    contactCurrent(next){return !knit||knit.matches(next)},
    get suspended(){return knit?.suspended},
    get inactiveMarks(){return knit?.inactive},
    get cloth(){return shell?.collision},
    get pulling(){return handles.length>0},
    get active(){return handles.length>0||bows.some(b=>b.mesh.parent&&b.active)},
    get strain(){return shell?.attrs.strain},get damage(){return shell?.attrs.damage},
    get positions(){return shell?.attrs.position},get indices(){return shell?.geometry.index.array},
    get pinCount(){return pins.length},get tears(){return knit?.runs.length??0}}
}
