// Infer attachment regions and propose initial 3D placement for sewn panels.
// Drafting coordinates and all returned offsets are millimetres. This module
// deliberately does not depend on an avatar; limb-mapping.js can later replace
// the nominal offsets with joint-derived local frames.
import {edgeLength,outline,sampleEdge,validatePattern,normalizePattern} from '../clothing/pattern.js'

const regions=new Set(['torso-front','torso-back','arm-left','arm-right','leg-left','leg-right','neck','free'])
const clamp=(n,a,b)=>Math.min(b,Math.max(a,n))
const round=n=>Math.round(n*1000)/1000
const regionSide=region=>region.endsWith('-left')?'left':region.endsWith('-right')?'right':null

// Keep both the id and authored name: imported patterns often only identify a
// sleeve or collar in one of them. Split camelCase before normalizing separators.
function label(panel){
  return `${panel.id} ${panel.name||''}`.replace(/([a-z])([A-Z])/g,'$1 $2').toLowerCase()
}
function tokens(text){return text.match(/[a-z]+|[0-9]+/g)??[]}
function namedSide(text){
  const words=tokens(text),compact=text.replace(/[^a-z0-9]/g,'')
  const suffix=/(?:sleeve|arm|leg)([lr])$/.exec(compact)?.[1]
  const left=words.includes('left')||words.includes('l')||suffix==='l'
  const right=words.includes('right')||words.includes('r')||suffix==='r'
  return left===right?null:left?'left':'right'
}
function explicitRegion(panel){
  const attach=typeof panel.attach==='string'?panel.attach:panel.attach?.region
  const value=attach??panel.region
  if(regions.has(value))return value
  if(value==='front'||value==='back')return 'torso-'+value
  return null
}

function measure(panel){
  const path=outline(panel,16),xs=path.map(p=>p.x),ys=path.map(p=>p.y)
  const minX=Math.min(...xs),maxX=Math.max(...xs),minY=Math.min(...ys),maxY=Math.max(...ys)
  const lengths=panel.points.map((_,i)=>edgeLength(panel,i))
  return {minX,maxX,minY,maxY,width:maxX-minX,height:maxY-minY,centerX:(minX+maxX)/2,
    lengths,perimeter:lengths.reduce((a,b)=>a+b,0),curved:panel.points.map(p=>Number.isFinite(p.cx)&&Number.isFinite(p.cy))}
}

// Two separated, approximately parallel straight edges are the underarms of a
// conventional sleeve. A curved remaining chain is the cap (or cap plus hem).
function sleeveShape(panel,m){
  if(panel.points.length>7||m.curved.every(v=>!v))return false
  const n=panel.points.length,minimum=Math.max(35,Math.max(m.width,m.height)*.22,m.perimeter*.08)
  const vector=i=>{
    const a=sampleEdge(panel,i,0),b=sampleEdge(panel,i,1)
    return {x:b.x-a.x,y:b.y-a.y,length:Math.hypot(b.x-a.x,b.y-a.y)}
  }
  const chain=(from,to)=>{
    const edges=[]
    for(let k=(from+1)%n;k!==to;k=(k+1)%n)edges.push(k)
    return edges
  }
  const chainLength=edges=>edges.reduce((sum,k)=>sum+m.lengths[k],0)
  for(let i=0;i<n;i++)for(let j=i+1;j<n;j++){
    if(j===i+1||(i===0&&j===n-1)||m.curved[i]||m.curved[j])continue
    if(m.lengths[i]<minimum||m.lengths[j]<minimum)continue
    const a=vector(i),b=vector(j),parallel=Math.abs(a.x*b.x+a.y*b.y)/(a.length*b.length||1)
    if(parallel<.8)continue
    const first=chain(i,j),second=chain(j,i)
    for(const [cap,hem] of [[first,second],[second,first]]){
      if(!cap.length||!cap.every(k=>m.curved[k]))continue
      const curves=cap.filter(k=>m.lengths[k]>=Math.max(25,m.perimeter*.06)).length
      // A multi-curve cap is characteristic. For a single-curve cap, require
      // it to dominate the opposite (usually hem) chain so a bodice's curved
      // hem and armholes do not make the whole bodice look like a sleeve.
      if(curves>=2||(curves===1&&chainLength(cap)>chainLength(hem)*1.05))return true
    }
  }
  return false
}

function legShape(panel,m){
  if(panel.points.length>8||m.height<450||m.height/Math.max(1,m.width)<1.6||m.width>350)return false
  const sides=m.lengths.filter((length,i)=>{
    if(length<m.height*.45)return false
    const a=sampleEdge(panel,i,0),b=sampleEdge(panel,i,1)
    return Math.abs(b.y-a.y)>Math.abs(b.x-a.x)*1.5
  })
  return sides.length>=2
}

function neckShape(m){
  const long=Math.max(m.width,m.height),thin=Math.min(m.width,m.height)
  return long>=120&&thin<=110&&long/Math.max(1,thin)>=3.5
}
function pocketShape(panel,m){
  return panel.points.length<=6&&Math.max(m.width,m.height)<=180&&
    Math.max(m.width,m.height)/Math.max(1,Math.min(m.width,m.height))<3.5
}
function torsoName(text){
  const words=tokens(text)
  return words.includes('front')||words.includes('back')||words.includes('bodice')
}

function initialState(panel,m){
  const text=label(panel),words=tokens(text),explicit=explicitRegion(panel),side=namedSide(text)
  const base={panel,m,text,side,sideSource:side?'name':null,explicit:!!explicit,reason:'',confidence:0}
  if(explicit){
    const kind=explicit.startsWith('arm-')?'arm':explicit.startsWith('leg-')?'leg':explicit.startsWith('torso-')?'torso':explicit
    return {...base,kind,side:regionSide(explicit)??side,sideSource:regionSide(explicit)?'explicit':base.sideSource,
      placement:explicit.startsWith('torso-')?explicit.slice(6):panel.placement==='back'?'back':'front',
      reason:'Explicit panel attachment region.',confidence:1}
  }
  if(words.includes('neckband')||words.includes('collar')||words.includes('turtleneck')||
    text.includes('neck band')||text.includes('neck binding')||words.includes('neck'))
    return {...base,kind:'neck',reason:'Collar or neckband panel name.',confidence:.98}
  if(words.includes('sleeve')||words.includes('sleeves'))
    return {...base,kind:'arm',reason:'Sleeve-like panel name.',confidence:.97}
  if(words.some(w=>['leg','legs','trouser','trousers','pant','pants','legging','leggings'].includes(w)))
    return {...base,kind:'leg',reason:'Trouser-leg panel name.',confidence:.95}
  if(words.some(w=>['pocket','patch','tab'].includes(w)))
    return {...base,kind:'free',reason:'Pocket, patch or small trim panel name.',confidence:.95}
  if(neckShape(m))return {...base,kind:'neck',reason:'Long, thin strip consistent with a neck loop.',confidence:.82}
  // Do not reinterpret a named front/back bodice as a sleeve merely because
  // its two side seams and curved armholes resemble a sleeve construction.
  if(torsoName(text))return {...base,kind:'torso',placement:panel.placement==='back'?'back':'front',
    reason:'Front/back bodice panel name and placement.',confidence:.92}
  if(sleeveShape(panel,m))return {...base,kind:'arm',reason:'Two long straight underarm edges and a curved cap.',confidence:.72}
  if(legShape(panel,m))return {...base,kind:'leg',reason:'Tall, narrow panel with two long leg edges.',confidence:.64}
  if(pocketShape(panel,m))return {...base,kind:'free',reason:'Small compact panel consistent with a pocket or patch.',confidence:.78}
  return {...base,kind:'torso',placement:panel.placement==='back'?'back':'front',
    reason:'Defaulted to the authored torso placement.',confidence:.55}
}

function spanPoint(panel,span,t){
  const start=span.start??0,end=span.end??1
  return sampleEdge(panel,span.edge,start+(end-start)*t)
}

// Armholes are lateral, upper torso edges. Necklines are central and hems are
// low, so neither should pull an attached strip onto an arm.
function armholeSide(panel,m,span){
  if(!Number.isInteger(span.edge)||span.edge<0||span.edge>=panel.points.length)return null
  const length=edgeLength(panel,span.edge,span.start??0,span.end??1)
  if(length<40||m.width<1||m.height<1)return null
  const points=[.25,.5,.75].map(t=>spanPoint(panel,span,t))
  const x=points.reduce((v,p)=>v+p.x,0)/points.length
  const y=points.reduce((v,p)=>v+p.y,0)/points.length
  const lateral=(x-m.centerX)/(m.width/2),vertical=(y-m.minY)/m.height
  if(Math.abs(lateral)<.55||vertical<-.05||vertical>.65)return null
  const a=spanPoint(panel,span,0),b=spanPoint(panel,span,1)
  const curved=m.curved[span.edge],upright=Math.abs(b.y-a.y)>Math.abs(b.x-a.x)*.6
  if(!curved&&(!upright||vertical<.08))return null
  return lateral<0?'left':'right'
}

function draftingSide(state,torsoCenter){
  const x=Number.isFinite(state.panel.layout?.x)?state.panel.layout.x:state.m.centerX
  return Math.abs(x-torsoCenter)>=20?x<torsoCenter?'left':'right':null
}

export function inferPanelRegions(pattern){
  validatePattern(pattern)
  const states=new Map(pattern.panels.map(panel=>{
    const m=measure(panel)
    return [panel.id,initialState(panel,m)]
  }))
  const warnings=[],votes=new Map(pattern.panels.map(panel=>[panel.id,[]]))

  // A seam to a lateral upper-torso edge is stronger evidence than a file's
  // panel naming. It also gives the anatomical side in the same X convention
  // used by pattern-fit.js (front and back share anatomical X).
  for(const seam of pattern.seams)for(const [torsoSpan,otherSpan] of [[seam.a,seam.b],[seam.b,seam.a]]){
    const torso=states.get(torsoSpan.panel),other=states.get(otherSpan.panel)
    if(!torso||!other||torso===other||torso.kind!=='torso'||['neck','leg','free'].includes(other.kind)||torsoName(other.text))continue
    const side=armholeSide(torso.panel,torso.m,torsoSpan)
    if(!side)continue
    votes.get(other.panel.id).push({side,torso:torso.panel.id,edge:torsoSpan.edge})
    if(other.kind!=='arm'){
      if(other.explicit)continue
      other.kind='arm';other.confidence=.94
      other.reason=`Connected to a torso armhole on ${torso.panel.id}.`
    }
  }

  const torsoStates=[...states.values()].filter(s=>s.kind==='torso')
  const torsoCenter=torsoStates.length?torsoStates.reduce((v,s)=>v+s.m.centerX,0)/torsoStates.length:0
  for(const state of states.values()){
    if(state.kind!=='arm')continue
    const evidence=votes.get(state.panel.id)
    if(evidence.length){
      const left=evidence.filter(v=>v.side==='left').length,right=evidence.length-left
      let side=left===right?state.side??evidence[0].side:left>right?'left':'right'
      if(left&&right)warnings.push(`Panel ${state.panel.id} has seams to both armholes; using ${side}.`)
      if(state.side&&state.side!==side){
        warnings.push(`Panel ${state.panel.id} name suggests ${state.side}, but its armhole seams indicate ${side}.`)
        if(state.sideSource==='explicit')side=state.side
      }
      if(state.sideSource!=='explicit'){
        state.side=side;state.sideSource='seam';state.confidence=Math.max(state.confidence,.96)
        const match=evidence.find(v=>v.side===side)??evidence[0]
        state.reason=`Connected to the ${side} armhole on ${match.torso} (edge ${match.edge}).`
      }
    }else if(!state.side){
      state.side=draftingSide(state,torsoCenter)
      if(state.side)state.sideSource='layout'
    }
  }

  // Deterministic fallback for mirrored pieces drafted on top of each other.
  for(const kind of ['arm','leg']){
    const group=[...states.values()].filter(s=>s.kind===kind)
    for(const state of group)if(!state.side){
      state.side=draftingSide(state,torsoCenter)
      if(state.side)state.sideSource='layout'
    }
    for(const state of group)if(!state.side){
      const left=group.filter(s=>s.side==='left').length,right=group.filter(s=>s.side==='right').length
      state.side=left<=right?'left':'right';state.sideSource='fallback';state.confidence=Math.max(.35,state.confidence-.15)
      warnings.push(`Panel ${state.panel.id} has no clear ${kind} side; assigned ${state.side}.`)
    }
  }

  const panels=pattern.panels.map(panel=>{
    const state=states.get(panel.id)
    let region,reason=state.reason,confidence=state.confidence
    if(state.kind==='arm'||state.kind==='leg'){
      region=`${state.kind}-${state.side}`
      if(state.sideSource==='name')reason+=` Side comes from the panel name (${state.side}).`
      else if(state.sideSource==='layout')reason+=` Side comes from the drafting layout (${state.side}).`
    }else if(state.kind==='torso')region=`torso-${state.placement}`
    else region=state.kind
    return {id:panel.id,region,reason,confidence:round(clamp(confidence,0,1))}
  })
  return {panels,warnings:warnings.slice(0,128)}
}

function option(opts,key,fallback,min,max){
  const value=opts[key]??fallback
  if(!Number.isFinite(value))throw new TypeError(`${key} must be a finite number.`)
  return clamp(value,min,max)
}
function naturalLayout(panel,m,preserve){
  if(preserve&&Number.isFinite(panel.layout?.x)&&Number.isFinite(panel.layout?.y))
    return {x:round(panel.layout.x),y:round(panel.layout.y)}
  return {x:round(m.centerX),y:round(m.minY)}
}

export function proposeArrangement(pattern,opts={}){
  if(!opts||typeof opts!=='object'||Array.isArray(opts))throw new TypeError('Arrangement options must be an object.')
  const inferred=inferPanelRegions(pattern),byId=new Map(pattern.panels.map(panel=>[panel.id,panel]))
  const armOffset=option(opts,'armOffsetMm',320,0,2000),hipOffset=option(opts,'hipOffsetMm',95,0,1000)
  const armDrop=option(opts,'armDropMm',0,-2000,2000),legDrop=option(opts,'legDropMm',0,-2000,2000)
  const neckRise=option(opts,'neckRiseMm',55,-1000,1000),preserve=opts.preserveLayout!==false
  const panels=inferred.panels.map(info=>{
    const panel=byId.get(info.id),m=measure(panel),side=regionSide(info.region)
    let placement=null,offsetMm=[0,0,0],rotationDeg=0
    if(info.region.startsWith('torso-'))placement=info.region==='torso-back'?'back':'front'
    else if(info.region.startsWith('arm-'))offsetMm=[side==='left'?-armOffset:armOffset,armDrop,0]
    else if(info.region.startsWith('leg-'))offsetMm=[side==='left'?-hipOffset:hipOffset,legDrop,0]
    else if(info.region==='neck')offsetMm=[0,neckRise,0]
    else{
      // Free pieces are commonly hand-placed pockets. Keep their rigid transform.
      offsetMm=[panel.offsetX||0,panel.offsetY||0,panel.offsetZ||0]
      rotationDeg=panel.rotation||0
    }
    return {id:panel.id,region:info.region,placement,layout:naturalLayout(panel,m,preserve),
      rotationDeg:round(rotationDeg),offsetMm:offsetMm.map(round)}
  })
  return {panels,warnings:[...inferred.warnings]}
}

export function applyArrangement(pattern,arrangement){
  validatePattern(pattern)
  const entries=Array.isArray(arrangement)?arrangement:arrangement?.panels
  if(!Array.isArray(entries))throw new TypeError('Arrangement must be a panel array or proposeArrangement() result.')
  const known=new Set(pattern.panels.map(panel=>panel.id)),seen=new Set()
  for(const entry of entries){
    if(!entry||typeof entry.id!=='string'||!known.has(entry.id))throw new Error(`Unknown arrangement panel: ${entry?.id??'(missing id)'}.`)
    if(seen.has(entry.id))throw new Error(`Duplicate arrangement panel: ${entry.id}.`)
    seen.add(entry.id)
    if(![undefined,null,'front','back'].includes(entry.placement))throw new Error(`Invalid placement for panel ${entry.id}.`)
    if(entry.layout!==undefined&&(!Number.isFinite(entry.layout?.x)||!Number.isFinite(entry.layout?.y)))
      throw new Error(`Invalid layout for panel ${entry.id}.`)
    if(entry.rotationDeg!==undefined&&!Number.isFinite(entry.rotationDeg))throw new Error(`Invalid rotation for panel ${entry.id}.`)
    if(entry.offsetMm!==undefined&&(!Array.isArray(entry.offsetMm)||entry.offsetMm.length!==3||!entry.offsetMm.every(Number.isFinite)))
      throw new Error(`Invalid offset for panel ${entry.id}.`)
  }
  const draft=structuredClone(pattern),byId=new Map(entries.map(entry=>[entry.id,entry]))
  for(const panel of draft.panels){
    const entry=byId.get(panel.id)
    if(!entry)continue
    // normalizePattern currently supports only front/back. Null means that a
    // future region-aware fitter should not use torso placement for this panel.
    if(entry.placement!==undefined)panel.placement=entry.placement??'front'
    if(entry.layout)panel.layout={x:entry.layout.x,y:entry.layout.y}
    if(entry.rotationDeg!==undefined)panel.rotation=entry.rotationDeg
    if(entry.offsetMm)[panel.offsetX,panel.offsetY,panel.offsetZ]=entry.offsetMm
    if(typeof entry.region==='string'&&regions.has(entry.region))panel.attach=entry.region
  }
  const normalized=normalizePattern(draft,pattern.kind,true)
  validatePattern(normalized)
  return normalized
}
