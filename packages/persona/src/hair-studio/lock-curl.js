// SPDX-License-Identifier: Apache-2.0
// Adapted from GroomLab (Copyright 2026 Nick Rutlinh), curl_op.cpp and
// look.slang, 5963914. Modified for Humanoit: JS, transported lock frames,
// tip-relative phase, mirrored styling, fixed stations and editable deltas.
// See public/licenses/GroomLab-{LICENSE,NOTICE}.txt.
import {CatmullRomCurve3,Vector3} from 'three'
import {smooth} from '../math/mesh.js'
import {commitShape} from './shape-stroke.js'
import {N,stride} from './curves.js'
import {scalpOrigin} from './scalp-field.js'

export function commitCurl(groom,stroke){
  commitShape(groom,stroke)
  groom.curlGuides=[...new Set([...(groom.curlGuides??[]),...stroke.hits.map(([id])=>id)])]
}

export const presets={
  blowout:{radius:17,pitch:155,start:.64,flatness:.35,tip:1.2,variation:.12},
  hollywood:{radius:13,pitch:126,start:.47,flatness:.24,tip:.92,variation:.2},
  beach:{radius:12,pitch:160,start:.36,flatness:.62,tip:.32,variation:.62},
  ringlets:{radius:12,pitch:90,start:.35,flatness:.08,tip:.95,variation:.25},
  coils:{radius:7,pitch:52,start:.19,flatness:0,tip:1,variation:.35}
}
export function curlSettings(input){
  return {roll:0,phase:125,direction:'mirror',keepLength:true,...presets[input.preset??'hollywood'],...input}
}
function jitter(name){
  let hash=2166136261
  for(const ch of name)hash=Math.imul(hash^ch.charCodeAt(0),16777619)
  return (hash>>>0)/2147483648-1
}
function checkNames(names,locks){
  for(const name of names??[])if(!locks.some(l=>l.name===name))throw Error('Unknown curl group: '+name)
}

// Work in scalp-local millimetres. A single displacement per station for
// the whole bundle prevents neighbouring strand phases cancelling out.
function bend(points,name,settings){
  const {start,tip,flatness,radius,phase,direction,variation,keepLength}=settings
  const last=points.length-1,arc=[0]
  for(let i=1;i<=last;i++)arc.push(arc[i-1]+points[i].distanceTo(points[i-1]))
  const total=arc[last],onset=Math.max(12,total*start)
  if(total-onset<6||(!settings.groups&&points[last].y>-55))return
  const sign=Math.sign(points[Math.round(last*.7)].x)||1
  const hand=direction==='left'?-1:direction==='right'?1:direction==='reverse'?-sign:sign
  const noise=variation*jitter(name.replace(/^(Left|Right) /,''))
  const desired=settings.pitch*(1+.13*noise)
  // At least four stations per turn, even at the sparse end of a guide.
  const pitch=Math.max(desired,4*total/(N-1)*1.4)
  const plane=new Vector3(1,0,0),out=[points[0]]
  const delta=new Vector3()
  for(let i=1;i<=last;i++){
    const p=points[i],s=arc[i]
    if(s<=onset){out.push(p);continue}
    const axis=points[Math.min(last,i+2)].clone().sub(points[Math.max(0,i-2)])
    if(axis.lengthSq()<1e-8)axis.set(0,-1,0)
    axis.normalize()
    plane.addScaledVector(axis,-plane.dot(axis))
    if(plane.lengthSq()<1e-6)plane.set(0,0,1).cross(axis)
    if(plane.lengthSq()<1e-6)plane.set(0,1,0).cross(axis)
    plane.normalize()
    const v=(s-onset)/(total-onset)
    const r=radius*(1+.18*noise)*smooth(0,Math.min(pitch*.38,(total-onset)*.7),s-onset)*
      (1+(tip-1)*smooth(.55,1,v))
    const angle=phase*Math.PI/180+noise*2.3+2*Math.PI*(s-total)/pitch
    const normal=new Vector3().crossVectors(axis,plane)
    const offset=plane.clone().multiplyScalar(sign*r*Math.cos(angle))
      .addScaledVector(normal,sign*hand*r*(1-flatness)*Math.sin(angle))
    if(settings.roll){
      // A finishing turn toward the neck, strongest on the back layer.
      // Lift away from the shoulder before turning the free ends inward.
      const end=points[last],depth=smooth(0,85,-end.z)
      const amount=settings.roll*(.25+.75*depth)
      const reach=Math.max(1,Math.hypot(end.x,end.z))
      const turn=smooth(.68,1,v)*amount
      offset.x-=turn*end.x/reach
      offset.z-=turn*end.z/reach
      offset.y+=Math.abs(amount)*smooth(.36,1,v)
    }
    if(keepLength){
      // Project each increment back to its original length. Tight curls
      // shorten the hanging length instead of stretching the strand.
      const step=p.clone().sub(points[i-1]).add(offset).sub(delta)
      if(step.lengthSq()<1e-12)step.copy(p).sub(points[i-1])
      out.push(out[i-1].clone().add(step.setLength(s-arc[i-1])))
    }else out.push(p.clone().add(offset))
    delta.copy(offset)
  }
  return {out,limited:pitch>desired}
}

// Offline path authoring and MCP proposals share the same operation. The
// recipe carries the resulting points, so importing it won't curl twice.
export function curlPaths(locks,input){
  checkNames(input.groups,locks)
  const settings=curlSettings(input)
  let changed=0,limited=0
  for(const lock of locks){
    if(input.groups&&!input.groups.includes(lock.name))continue
    const curve=new CatmullRomCurve3(lock.points.map(p=>new Vector3(...p)))
    const points=curve.getSpacedPoints(Math.min(60,Math.max(3,Math.floor(curve.getLength()/4))))
    const result=bend(points,lock.name,settings)
    if(!result)continue
    const path=[points[0]]
    for(const p of result.out.slice(1))if(p.distanceTo(path.at(-1))>=1)path.push(p)
    if(path.length<2)continue
    lock.points=path.map(p=>p.toArray())
    lock.curled=true
    changed++
    if(result.limited)limited++
  }
  if(!changed)throw Error('No curlable locks. Select a longer path or start earlier.')
  return {changed,limited}
}

// Older grooms may have overlapping or incomplete group labels. Resolve a
// guide once, then cluster unlabelled guides by proximity at mid-length.
export function curlStroke({out,zones},groups=[],input,{zone,guideFilter}={}){
  checkNames(input.groups,groups)
  const selected=id=>(!zone||zones[id]===zone)&&(!guideFilter||guideFilter.has(id))
  const used=new Set(),sets=new Map()
  for(const group of groups){
    if(input.groups&&!input.groups.includes(group.name))continue
    const ids=group.guides.filter(id=>selected(id)&&!used.has(id))
    if(ids.length)sets.set(group.name,ids)
    for(const id of ids)used.add(id)
  }
  const origin=new Vector3(...scalpOrigin)
  const position=(id,j)=>new Vector3().fromArray(out,id*stride+3*j).sub(origin).multiplyScalar(1000)
  if(!input.groups)for(let id=0;id<out.length/stride;id++){
    if(!selected(id)||used.has(id))continue
    const key=position(id,Math.floor(N/2)).toArray().map(v=>Math.round(v/20)).join(',')
    const name='\u0000cell '+key
    if(!sets.has(name))sets.set(name,[])
    sets.get(name).push(id)
  }
  const hits=[],settings=curlSettings(input)
  let limited=0,changed=0
  for(const [name,ids] of sets){
    const points=Array.from({length:N},(_,j)=>{
      const center=new Vector3()
      for(const id of ids)center.add(position(id,j))
      return center.divideScalar(ids.length)
    })
    const result=bend(points,name,guideFilter?{...settings,groups:[name]}:settings)
    if(!result)continue
    const path=[1]
    for(let j=1;j<N;j++)for(const d of result.out[j].clone().sub(points[j]).toArray())path.push(Math.round(100*d))
    if(!path.slice(1).some(Boolean))continue
    for(const id of ids)hits.push([id,path.slice()])
    changed++
    if(result.limited)limited++
  }
  if(!hits.length)throw Error('No curlable guides. Check the section, lock selection and curl start.')
  return {stroke:{op:'Shape',hits},changed,limited}
}
