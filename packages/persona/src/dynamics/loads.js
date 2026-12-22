import {Vector3} from 'three'
import {clamp,smooth} from './contact.js'
import {makePressureField} from './traction.js'
import {createLocalLoads} from './local-loads.js'

// The load is dimensionless. The cap already includes the contact width
// constraint. Scaling softness therefore cannot exceed the requested travel.
export const indentation=(c,softness)=>c.limit*(-Math.expm1(-12*c.load*Math.max(0,softness)))

// Bind a drafted edge to the same triangles used by its authored pins. Walking
// the connected surface keeps an adjacent folded limb out of the patch. Only
// the pin separation changes with animation, so cache the projections per cut.
function bindEdges(body,edges,radius){
  const {anchor,topology:{offsets,neighbors}}=body
  const points=[],samples=[],n=anchor.length/3,seen=new Uint32Array(n)
  function project(i,x,y,z,edge){
    const {a,b}=edge,dx=b.x-a.x,dy=b.y-a.y,dz=b.z-a.z
    const t=clamp(((x-a.x)*dx+(y-a.y)*dy+(z-a.z)*dz)/(dx*dx+dy*dy+dz*dz||1))
    const distance=Math.hypot(x-a.x-t*dx,y-a.y-t*dy,z-a.z-t*dz)
    if(distance>radius+.024&&i<n)return false
    if(!samples[i]){
      if(i<n)points.push(i)
      samples[i]={x,y,z,distance,edge,t}
    }else if(distance<samples[i].distance)Object.assign(samples[i],{distance,edge,t})
    return true
  }
  for(let j=0;j<edges.length;j++){
    const edge=edges[j],todo=[...edge.a.triangle,...edge.b.triangle]
    while(todo.length){
      const i=todo.pop()
      if(seen[i]===j+1)continue
      seen[i]=j+1
      if(!project(i,anchor[3*i],anchor[3*i+1],anchor[3*i+2],edge))continue
      for(let k=offsets[i];k<offsets[i+1];k++)todo.push(neighbors[k])
    }
  }
  let previous
  function prepare(region){
    if(!region||previous===region.parents)return
    previous=region.parents
    samples.length=n
    // Unsigned distance cannot be interpolated across the centre of a narrow
    // band. Project each child onto the incident segments in material space.
    for(let j=0,i=n;j<previous.length;j+=2,i++){
      const a=samples[previous[j]],b=samples[previous[j+1]]
      if(!a||!b)continue
      const x=(a.x+b.x)*.5,y=(a.y+b.y)*.5,z=(a.z+b.z)*.5
      project(i,x,y,z,a.edge)
      if(a.edge!==b.edge)project(i,x,y,z,b.edge)
    }
  }
  function touch(i){
    const {edge:{a,b,load},t}=samples[i]
    return load*(a.touch+(b.touch-a.touch)*t)
  }
  return {points,radius,prepare,touch,distance:i=>samples[i].distance}
}

// Recovery is local to the lifted portion of a band. Keep one response per
// stable body vertex and interpolate on the temporary subdivision patch.
// A reattached arc can press immediately. A lifted arc relaxes toward zero.
export function createLoadFields(body,ids,regions,model){
  const {anchor}=body,n=anchor.length/3,point=new Vector3()
  const history=new Map()
  const bindings=new WeakMap()
  const track={}
  const local=createLocalLoads(body,ids,regions)
  let previousTime,settling=false,stack=new Float32Array(0)
  function reset(){
    history.clear();local.reset();previousTime=undefined;settling=false
  }
  function build(tools,softness){
    const fields=[],active=new Set()
    const {contactAt,contactTime}=tools
    if(contactTime<previousTime)reset()
    const dt=contactTime==null?1000/60:previousTime==null?0:Math.max(0,contactTime-previousTime)
    previousTime=contactTime;settling=false
    let cleared=false
    for(const c of tools.garments??[]){
      const {load,half,spread,region:kind,plane}=c
      const waist=kind==='torso'
      const transition=waist?Math.max(.022,c.limit*1.4):.022
      const shoulder=Math.min(transition,Math.max(.005,half*.85))
      const radius=spread?half+3*spread:half+2*shoulder
      let path,depth
      if(!plane){
        const edges=tools.elasticEdges?.(c.id)
        if(!edges?.length)continue
        path=bindings.get(edges)
        if(!edges.some(e=>e.a.touch||e.b.touch)&&(!path||history.get(c.id+'/edge')?.path!==path))continue
        if(path?.radius!==radius){
          path=bindEdges(body,edges,radius)
          bindings.set(edges,path)
        }
        depth={}
        for(const i of path.points)depth[ids.zone[i]]??=indentation(c,softness(ids.zone[i]))
      }
      const limit=path?Math.max(0,...Object.values(depth)):indentation(c,softness(kind))
      if(!limit)continue
      const pointsIn=waist?model?.restPositions??anchor:anchor
      const coordinate=path?path.distance:i=>pointsIn[3*i+1]+plane.x*Math.abs(pointsIn[3*i])+plane.z*pointsIn[3*i+2]-plane.level
      const taper=d=>1-smooth((Math.abs(d)-radius)/.024)
      const sides=path?['edge']:waist?['waist']:c.side==='left'?['l']:c.side==='right'?['r']:['l','r']
      for(const side of sides){
        const key=c.id+'/'+side,points=[],result={id:c.id,side,peak:0}
        const live=!!path||typeof contactAt==='function'
        const decay=c.recovery>0&&Number.isFinite(dt)?Math.exp(-4.60517*Math.min(dt,50)/c.recovery):0
        let response,loaded=false
        if(live){
          active.add(key)
          const old=history.get(key)
          if(old?.path===path)response=old?.response
          if(!response){
            response=new Float32Array(n).fill(NaN)
            history.set(key,{path,response})
          }
        }
        for(const i of path?.points??regions[kind]){
          if(!path&&!waist&&ids.side[i]!==side)continue
          const d=coordinate(i)
          if(Math.abs(d)>radius+.024)continue
          points.push(i)
          if(live){
            const sample=path?path.touch(i)*depth[ids.zone[i]]/limit:contactAt(c.id,side,point.fromArray(anchor,3*i))
            const target=Number.isFinite(sample)?clamp(sample):1
            const old=response[i]
            if(old>target+.001&&decay){
              // Recovery is expressed in milliseconds to 99% release.
              response[i]=target+(old-target)*decay
              if(response[i]-target>.001)settling=true
            }else response[i]=target
            if(response[i]>0)loaded=true
          }
        }
        if(path&&!loaded){history.delete(key);continue}
        if(!points.length)continue
        function apply(p,k,y,weight,normals){
          if(!weight)return 0
          const x=path?path.distance(k/3):Math.abs(y)
          if(x>=radius)return 0
          const edge=Math.min(half*.7,shoulder)
          const bed=1-smooth((x-half+edge)/(edge*1.7))
          let deformation
          if(spread){
            const d=Math.max(0,x-half*.6)/spread
            const roll=smooth(d/1.85)*(1-smooth((d-1.85)/1.15))
            deformation=Math.exp(-d*d)*(1-smooth(d-2))-.0038*c.bulge*roll
          }else{
            const roll=smooth((x-half)/shoulder)*(1-smooth((x-half-shoulder)/shoulder))
            deformation=bed-.0045*c.bulge*roll
          }
          let amount=limit*weight*deformation
          if(fields.length>1){
            // A stack of duplicate bands should never invert a limb.
            if(!cleared){
              if(stack.length<p.length/3)stack=new Float32Array(p.length/3)
              else stack.fill(0,0,p.length/3)
              cleared=true
            }
            const i=k/3
            // A second garment must neither cancel a deeper existing cinch
            // nor double its travel. Preserve the original cap on limbs.
            const cap=waist?Math.max(.015,limit):.015
            amount=clamp(amount,-.008-stack[i],Math.max(0,cap-stack[i]))
            stack[i]+=amount
          }
          p[k]-=amount*normals[k]
          p[k+1]-=amount*normals[k+1]
          p[k+2]-=amount*normals[k+2]
          result.peak=Math.max(result.peak,amount)
          return weight*bed*load
        }
        // A moving strip can keep a stable refinement mask. For
        // narrow wraps, include the whole travel path in the subdivision mask
        // and move the reconstruction weights and pressure inside that patch.
        let support
        if(c.sweep){
          track[side]??=regions.legs.filter(i=>ids.side[i]===side&&anchor[3*i+1]>c.sweep[0]&&anchor[3*i+1]<c.sweep[1])
          support=track[side]
        }
        fields.push({points,support,prepare:path?.prepare,coordinate:path?null:coordinate,limit,
          apply,falloff:(p,k)=>taper(coordinate(k/3)),response,result})
      }
    }
    for(const key of history.keys())if(!active.has(key))history.delete(key)
    local.build(fields,tools,softness,dt)
    return fields
  }
  return {build,reset,retained:local.retained,recovering:()=>settling||local.recovering()}
}

// The overlay shows relative load on the contact patch. Keep it independent
// of the artistic bulge, depth cap and smoothing applied to the skin.
export function createPressurePreview(){
  const projectLoad=makePressureField()
  let traction,load
  function begin(surface){
    const count=surface.length/3
    if(traction?.length!==count){
      traction=new Float32Array(count)
      load=new Float32Array(count)
    }else traction.fill(0)
    return traction
  }
  function display(surface,t,pressure){
    projectLoad(surface,t,traction,load)
    for(let i=0;i<pressure.length;i++)if(load[i]>0&&Number.isFinite(load[i]))
      pressure[i]=Math.max(pressure[i],-Math.expm1(-12*load[i]))
  }
  return {begin,display}
}

