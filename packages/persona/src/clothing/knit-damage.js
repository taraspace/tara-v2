import {Triangle,Vector3} from 'three'
import {clamp,smooth} from '../math/mesh.js'
import {MAX_DAMAGE_MARKS} from './damage-record.js'
import {connectedPatch} from './fitted-patch.js'
import {preparePattern,sampleTear} from './tear-pattern.js'

const charts=new WeakMap()
export function releaseDamageChart(shell){charts.delete(shell)}
const tolerance=.002
const sideOf=x=>x>0?'l':'r'
const row=y=>Math.floor(y/.025)

// Query the intact reference surface, even while the display index has holes.
// A small height index keeps projection local on the long, narrow leg mesh.
function chart(shell){
  if(charts.has(shell))return charts.get(shell)
  const {restFaces,baseVertex,ref,keys,geometry}=shell
  const regions=new Map(),runs=new WeakMap()
  for(const {materialIndex,start,count} of geometry.groups){
    const region=keys[materialIndex]
    if(region==='band')continue
    const rows=regions.get(region)??new Map()
    regions.set(region,rows)
    for(let j=start;j<start+count;j+=3){
      const a=ref[3*baseVertex[restFaces[j]]+1]
      const b=ref[3*baseVertex[restFaces[j+1]]+1]
      const c=ref[3*baseVertex[restFaces[j+2]]+1]
      const last=row(Math.max(a,b,c)+tolerance)
      for(let k=row(Math.min(a,b,c)-tolerance);k<=last;k++){
        if(!rows.has(k))rows.set(k,[])
        rows.get(k).push(j)
      }
    }
  }
  const cache={regions,runs}
  charts.set(shell,cache)
  return cache
}

// A point at a stitch or seam can have several incident faces. Those count
// as one support, but a second disconnected sheet makes the hit ambiguous.
function locate(shell,{region,side,center,normal}){
  const {restFaces,baseVertex,ref}=shell
  const faces=chart(shell).regions.get(region)?.get(row(center.y))
  if(!faces||sideOf(center.x)!==side)return
  const triangle=new Triangle(),nearest=new Vector3(),n=new Vector3(),near=[]
  let best=Infinity,hit
  for(const j of faces){
    const a=baseVertex[restFaces[j]],b=baseVertex[restFaces[j+1]],c=baseVertex[restFaces[j+2]]
    const xa=ref[3*a],xb=ref[3*b],xc=ref[3*c]
    if(center.x<Math.min(xa,xb,xc)-tolerance||center.x>Math.max(xa,xb,xc)+tolerance)continue
    triangle.a.fromArray(ref,3*a)
    triangle.b.fromArray(ref,3*b)
    triangle.c.fromArray(ref,3*c)
    triangle.getNormal(n)
    if(!n.lengthSq()||normal&&n.dot(normal)<Math.SQRT1_2)continue
    triangle.closestPointToPoint(center,nearest)
    const d=nearest.distanceToSquared(center)
    if(!(d<=tolerance*tolerance))continue
    const corners=[a,b,c]
    near.push(corners)
    if(d<best){
      hit={corners,normal:n.clone()}
      best=d
    }
  }
  if(!hit)return
  // Allow small differences through the surface on remesh. Do not slide
  // sideways onto a surviving edge after the garment has been shortened.
  const origin=new Vector3().fromArray(ref,3*hit.corners[0])
  const depth=origin.sub(center).dot(hit.normal)
  if(best-depth*depth>1e-8)return
  const connected=new Set(hit.corners)
  let remaining=near
  while(remaining.length){
    const next=[]
    for(const face of remaining){
      if(face.some(i=>connected.has(i)))for(const i of face)connected.add(i)
      else next.push(face)
    }
    if(next.length===remaining.length)return
    remaining=next
  }
  return hit
}

// The gradient of the lengthwise material coordinate follows the bend
// around the ankle. Only the frame is stored, never a repeating weave UV.
function direction({ref,attrs:{uv}},[a,b,c],normal){
  const origin=new Vector3().fromArray(ref,3*a)
  const ab=new Vector3().fromArray(ref,3*b).sub(origin)
  const ac=new Vector3().fromArray(ref,3*c).sub(origin)
  ab.multiplyScalar(uv[2*c+1]-uv[2*a+1]).addScaledVector(ac,uv[2*a+1]-uv[2*b+1])
  const tangent=new Vector3().crossVectors(normal,ab)
  if(tangent.lengthSq()<1e-20){
    tangent.set(0,1,0)
    if(Math.abs(normal.y)>.95)tangent.set(0,0,-1)
    tangent.projectOnPlane(normal)
  }
  return tangent.normalize()
}

// Generator 1 stores full diameters in metres. Contact can evaluate the
// same field in a worker before there is a render shell.
export function damageRun(mark){
  const {id,kind,side,region,width,length,progress,seed}=mark
  const center=new Vector3().fromArray(mark.point),normal=new Vector3().fromArray(mark.normal).normalize()
  const tangent=new Vector3().fromArray(mark.tangent).projectOnPlane(normal).normalize()
  const cross=new Vector3().crossVectors(normal,tangent)
  const size=clamp((width*.5-.008)/.018,.4,1.7)
  const run={id,kind,side,region,width,length,progress,seed,center,normal,tangent,cross,size}
  return mark.pattern?preparePattern(run,mark.pattern):run
}

function projectMark(shell,mark,support){
  const cache=chart(shell)
  if(cache.runs.has(mark))return cache.runs.get(mark)
  const run=damageRun(mark)
  const hit=support??locate(shell,run)
  if(!hit){cache.runs.set(mark,null);return}
  const {ref,part,keys,h,settings}=shell
  const {center,region,side,width,length,tangent}=run
  const radius=.75*Math.max(width,length*(run.runScale??1))+.06
  const across2=Math.max(.034,.75*width+.01)**2
  function eligible(i){
    if(keys[part[i]]!==region||sideOf(ref[3*i])!==side)return false
    if(settings.width&&h[i]>=settings.edge-settings.width-1e-6)return false
    const x=ref[3*i]-center.x,y=ref[3*i+1]-center.y,z=ref[3*i+2]-center.z
    const along=x*tangent.x+y*tangent.y+z*tangent.z
    return x*x+y*y+z*z-along*along<across2
  }
  const patch=connectedPatch(shell,hit.corners,center,radius*1.4,ref,eligible)
  if(!patch.ids.length){cache.runs.set(mark,null);return}
  run.vertices=new Set(patch.ids)
  cache.runs.set(mark,run)
  return run
}

// Marks are immutable. Editing one reuses all other projected patches.
export function projectDamage(shell,marks=[]){
  const runs=[],inactive=[]
  for(const mark of marks){
    const run=projectMark(shell,mark)
    if(run)runs.push(run)
    else inactive.push(mark.id)
  }
  return {runs,inactive}
}

const sampled={}
// Coarse signals drive contact, collision and diagnostics. Never use their
// interpolated boundary as the visible cutout of an authored pattern.
export function tearValue(run,x,y,z,index){
  const {center,tangent,cross,kind}=run
  if(sideOf(x)!==sideOf(center.x)||index!=null&&run.vertices&&!run.vertices.has(index))return 0
  if(run.pattern){
    if(!sampleTear(sampled,run,x,y,z,true))return 0
    if(kind==='run')return Math.min(.38,sampled.run*.48*run.progress)
    return Math.max(sampled.cut,sampled.run*.49)
  }
  const dx=x-center.x,dy=y-center.y,dz=z-center.z
  const along=tangent?dx*tangent.x+dy*tangent.y+dz*tangent.z:dy
  const transverse=Math.sqrt(Math.max(0,dx*dx+dy*dy+dz*dz-along*along))
  const progress=kind==='run'?run.progress:1
  if(progress<=0)return 0
  const width=(run.width*.5||.008+run.size*.018)*(.5+.5*progress)
  const length=(run.length*.5||.013+run.size*.052)*progress
  if(transverse>Math.max(.009,1.5*width)||Math.abs(along)>1.5*length+.06*progress)return 0
  // Seeded metre-scale variation stays put as the opening grows. A run
  // thins the yarn but never crosses the pressure or removal thresholds.
  const phase=(run.seed??0)*(2*Math.PI/0x100000000)
  const across=cross?dx*cross.x+dy*cross.y+dz*cross.z:dx
  const grain=.92+.06*Math.cos(1500*across+120*along+phase)+.02*Math.sin(680*along-phase)
  const d=Math.sqrt((transverse/width)**2+(along/length)**2)
  const core=(kind==='run'?.38*progress:1)*(1-smooth(.7,1.45,d/grain))
  const end=1-smooth(length,length+.06*progress,Math.abs(along))
  return Math.max(core,.17*progress*end*(1-smooth(.002,.009,transverse)))
}

function nearestRun(runs,handle,grow){
  const {center,region,index}=handle,side=handle.side??sideOf(handle.sign??center.x)
  let pick,distance=Infinity
  for(const run of runs){
    if(run.region!==region||run.side!==side||index!=null&&run.vertices&&!run.vertices.has(index))continue
    const d=run.center.distanceToSquared(center)
    if(pick&&(d>distance||d===distance&&run.id>=pick.id))continue
    const coverage=tearValue(run,center.x,center.y,center.z)
    if(grow?d>.024**2&&(run.kind==='run'||coverage<.2):coverage<.01)continue
    pick=run
    distance=d
  }
  return pick
}

export function pickDamage(runs,handle){
  return nearestRun(runs,handle,false)?.id??null
}

export function repairDamage(marks,id){
  return marks.some(mark=>mark.id===id)?marks.filter(mark=>mark.id!==id):marks
}

function anchorFields(shell,marks,center,hit){
  let id=1
  for(const m of marks)id=Math.max(id,m.id+1)
  if(!Number.isSafeInteger(id)){
    id=1
    while(marks.some(m=>m.id===id))id++
  }
  const point=center.toArray(),normal=hit.normal.toArray()
  const tangent=direction(shell,hit.corners,hit.normal).toArray()
  let seed=Math.imul(id,0x9e3779b1)
  for(const v of point)seed=Math.imul(seed^Math.round(1e5*v),0x85ebca6b)
  return {id,point,normal,tangent,seed}
}

// Progress is normalized over the visible part of a hold. A direct tear
// goes straight to one. Return the same array for a rejected or spent edit.
export function growDamage(shell,marks,handle,progress=1){
  if(!Number.isFinite(progress)||progress<=0||!handle?.center)return marks
  const {region,center}=handle,side=handle.side??sideOf(handle.sign??center.x)
  const hit=locate(shell,{region,side,center})
  if(!hit)return marks
  progress=Math.min(1,progress)
  const kind=progress===1?'opening':'run'
  const nearby=nearestRun(projectDamage(shell,marks).runs,handle,true)
  if(nearby){
    const old=marks.find(m=>m.id===nearby.id)
    if(kind==='run'&&(old.kind==='opening'||progress<=old.progress))return marks
    // Keep the original frame and seed. Growing both radii preserves
    // everything that was already open, even across intersecting runs.
    const next={...old,kind,progress}
    if(old.kind==='opening'){
      const offset=new Vector3().subVectors(center,nearby.center)
      const along=offset.dot(nearby.tangent)
      const across=Math.sqrt(Math.max(0,offset.lengthSq()-along*along))
      // Keep the classic increment and cap. A pull at the rim can also
      // widen the short axis enough to bring that stitch inside the core.
      next.width=Math.max(old.width,Math.min(.0772,Math.max(old.width+.0126,2*across/.75)))
      next.length=Math.max(old.length,Math.min(.2028,Math.max(old.length+.0364,2*Math.abs(along)/.75)))
      if(next.width===old.width&&next.length===old.length)return marks
    }
    return marks.map(m=>m===old?next:m)
  }
  if(marks.length>=MAX_DAMAGE_MARKS)return marks
  const {id,point,normal,tangent,seed}=anchorFields(shell,marks,center,hit)
  const mark={id,kind,region,side,point,normal,tangent,width:.0304,length:.0676,progress,seed:seed>>>0}
  return projectMark(shell,mark,hit)?[...marks,mark].sort((a,b)=>a.id-b.id):marks
}

// Generator 2. Keep texture choice in the mark so a reload, a different
// mesh density, a worker and a portable export all show the same opening.
function newPattern(shell,marks,handle,progress){
  const {center,region}=handle
  const side=handle.side??sideOf(handle.sign??center.x)
  const hit=locate(shell,{region,side,center})
  if(!hit)return
  let {id,point,normal,tangent,seed}=anchorFields(shell,marks,center,hit)
  seed=(seed^(seed>>>16))>>>0
  // Deal all five silhouettes before repeating. Keep the small run
  // selection independent of the cutout, as in the split-mask material.
  const used=new Set(marks.filter(m=>m.pattern&&m.pattern.hole<5).slice(-4).map(m=>m.pattern.hole))
  let hole=(seed>>>8)%5
  while(used.has(hole))hole=(hole+1)%5
  const previous=marks.at(-1)?.pattern?.run
  let run=(seed>>>20)%3
  if(run===previous)run=(run+1)%3
  const scale=region==='toe'?.55:region==='heel'?.63:.68+.32*smooth(.088,.26,center.y)+.14*smooth(.54,.8,center.y)
  const variation=seed/4294967296
  const width=.128*scale*(.78+.44*variation)
  const length=.197*scale*(1.18-.36*variation)
  return {id,kind:progress===1?'opening':'run',region,side,point,normal,tangent,width,length,progress,seed,
    pattern:{hole,run,stretch:1,dx:0,dy:0}}
}

function nearbyPattern(runs,mark,center){
  const hits=[],delta=new Vector3()
  for(const r of runs){
    if(!r.pattern||mark.side!==r.side||mark.region!==r.region)continue
    delta.subVectors(center,r.center)
    if(Math.abs(delta.dot(r.normal))>r.depth)continue
    const dx=delta.dot(r.cross)-r.pattern.dx,dy=delta.dot(r.tangent)-r.pattern.dy
    const d=(dx/r.width)**2+(dy/r.length)**2
    const onRun=sampleTear(sampled,r,center.x,center.y,center.z,true)&&sampled.run>.085
    const inside=tearValue(r,center.x,center.y,center.z)>.6
    if(d<.62**2||onRun||inside)hits.push({r,d,dx,dy,inside,onRun})
  }
  return hits.sort((a,b)=>Number(b.inside)-Number(a.inside)||a.d-b.d||a.r.id-b.r.id)
}

// Sample the actual previous cutouts when choosing a replacement. Never
// trade a nearby hole for a larger decal that misses the previous opening.
function mergeOpening(shell,old,hit,other,mark){
  const {r,dx,dy}=hit
  const large=!!other||r.pattern.hole>=5
  const baseW=Math.max(old.width,mark.width)*1.35,baseH=Math.max(old.length,mark.length)*1.25
  let width=baseW,height=baseH,ox=old.pattern.dx+dx*.5,oy=old.pattern.dy+dy*.5
  if(other){
    const offset=other.r.center.clone().sub(r.center)
    const sx=offset.dot(r.cross)+other.r.pattern.dx-ox,sy=offset.dot(r.tangent)+other.r.pattern.dy-oy
    width=Math.max(baseW,other.r.width)+Math.abs(sx)*1.5
    height=Math.max(baseH,other.r.length)+Math.abs(sy)*2
    ox+=sx*.5;oy+=sy*.5
  }
  if(width>.33||height>.48||Math.abs(ox)>.2||Math.abs(oy)>.3)return
  const groups=[]
  for(const src of other?[r,other.r]:[r]){
    const samples=[]
    for(const i of src.vertices){
      const k=i*3,x=shell.ref[k],y=shell.ref[k+1],z=shell.ref[k+2]
      if(tearValue(src,x,y,z)>.94)samples.push(i)
    }
    groups.push(samples)
  }
  let best,score=-1
  for(const hole of large?[6,5]:[5,6]){
    for(const scale of [1,1.18,1.38]){
      const w=Math.min(width*scale,.33),h=Math.min(height*scale,.48)
      const candidate={...old,width:w,length:h,pattern:{hole,run:5,stretch:Math.max(old.pattern.stretch,other?.r.pattern.stretch??1),dx:ox,dy:oy}}
      const dest=damageRun(candidate)
      let coverage=1
      for(const indices of groups){
        let kept=0
        for(const i of indices){
          const k=3*i
          if(tearValue(dest,shell.ref[k],shell.ref[k+1],shell.ref[k+2])>.94)kept++
        }
        if(indices.length)coverage=Math.min(coverage,kept/indices.length)
      }
      const grabs=tearValue(dest,...mark.point)>.85
      const quality=coverage+(grabs?.3:0)-.15*(scale-1)
      if(coverage>=.75&&grabs&&quality>score){score=quality;best=candidate}
      if(best&&coverage>.9)return best
    }
    if(best)return best
  }
}

// Search the supported textile for an opening that leaves the existing
// lobes intact. A separate ladder can split into its own group of holes.
function fitAlongRun(shell,fresh,nearby,ladder){
  for(let attempt=0;attempt<(ladder?3:5);attempt++){
    const scale=1-(ladder?.08:.14)*attempt
    const candidate={...fresh,width:fresh.width*scale*(ladder?1.2:1),length:fresh.length*scale*(ladder?1.15:1)}
    if(ladder)candidate.pattern={...fresh.pattern,hole:5,run:5}
    const trial=damageRun(candidate)
    let conflict=false
    for(const {r} of nearby){
      if(r.kind!=='opening')continue
      if(tearValue(r,...candidate.point)>.65){conflict=true;break}
      for(const i of r.vertices){
        const k=i*3,x=shell.ref[k],y=shell.ref[k+1],z=shell.ref[k+2]
        if(tearValue(trial,x,y,z)>.65&&tearValue(r,x,y,z)>.65){conflict=true;break}
      }
      if(conflict)break
    }
    if(!conflict&&projectMark(shell,candidate))return candidate
  }
}
function extendRun(marks,old){
  if(old.pattern.stretch>=1.6)return marks
  const pattern={...old.pattern,stretch:Math.min(1.6,old.pattern.stretch+.15)}
  return marks.map(m=>m===old?{...old,pattern}:m)
}

export function growPattern(shell,marks,handle,progress=1){
  if(!Number.isFinite(progress)||progress<=0||!handle?.center)return marks
  const fresh=newPattern(shell,marks,handle,Math.min(progress,1))
  if(!fresh)return marks
  const nearby=nearbyPattern(projectDamage(shell,marks).runs,fresh,handle.center)
  const hit=nearby[0]
  if(hit){
    const old=marks.find(m=>m.id===hit.r.id)
    if(old.kind==='run'&&hit.d<.22**2){
      if(fresh.progress<=old.progress)return marks
      const next={...old,kind:fresh.kind,progress:fresh.progress}
      return marks.map(m=>m===old?next:m)
    }
    if(old.kind==='opening'&&fresh.kind==='opening'){
      const ladder=hit.onRun&&!hit.inside&&hit.d>.22**2
      if(ladder||old.pattern.hole===6){
        if(marks.length<MAX_DAMAGE_MARKS){
          const next=fitAlongRun(shell,fresh,nearby,ladder)
          if(next)return [...extendRun(marks,old),next].sort((a,b)=>a.id-b.id)
        }
        if(old.pattern.hole===6)return extendRun(marks,old)
      }
      const other=nearby.find(c=>c!==hit&&c.r.kind==='opening'&&c.r.pattern.hole>=5&&c.d<.42**2)
      const merged=mergeOpening(shell,old,hit,other,fresh)
      if(merged)return marks.filter(m=>m.id!==other?.r.id).map(m=>m===old?merged:m)
      if(hit.inside||hit.onRun)return extendRun(marks,old)
    }
  }
  if(marks.length>=MAX_DAMAGE_MARKS)return marks
  return projectMark(shell,fresh)?[...marks,fresh].sort((a,b)=>a.id-b.id):marks
}
