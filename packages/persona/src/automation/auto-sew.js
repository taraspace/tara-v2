// Conservative full-edge sewing suggestions for drafted panels. Drafting
// coordinates are not a 3D arrangement: semantic matches are therefore
// allowed before arrangement, while authored 3D transforms add a proximity
// check and contribute to confidence.
import {edgeLength,outline,sampleEdge,validatePattern,normalizePattern,panelSpacing} from '../clothing/pattern.js'

const clamp=(n,a,b)=>Math.min(b,Math.max(a,n))
const mix=(a,b,t)=>a+(b-a)*t
const round=(n,places=3)=>Number(n.toFixed(places))
const span=e=>({panel:e.panel,edge:e.edge,start:e.start??0,end:e.end??1})
const fullSpan=e=>({panel:e.panel,edge:e.edge,start:0,end:1})
const edgeKey=e=>e.panel+':'+e.edge
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z)
const curved=p=>Number.isFinite(p?.cx)&&Number.isFinite(p?.cy)

function options(toleranceMm,maxRatio){
  if(!Number.isFinite(toleranceMm)||toleranceMm<0)throw new RangeError('toleranceMm must be a non-negative number.')
  if(!Number.isFinite(maxRatio)||maxRatio<1)throw new RangeError('maxRatio must be at least 1.')
}

function sideHint(panel,label,centerX){
  const left=/(?:^|[^a-z])(?:left|l)(?:[^a-z]|$)/i.test(label)
  const right=/(?:^|[^a-z])(?:right|r)(?:[^a-z]|$)/i.test(label)
  if(left!==right)return left?-1:1
  if(Number.isFinite(panel.layout?.x)&&Math.abs(panel.layout.x-centerX)>10)return Math.sign(panel.layout.x-centerX)
  return 0
}

function analyzePanel(pattern,panel,index){
  const path=outline(panel),xs=path.map(p=>p.x),ys=path.map(p=>p.y)
  const minX=Math.min(...xs),maxX=Math.max(...xs),minY=Math.min(...ys),maxY=Math.max(...ys)
  const width=Math.max(.1,maxX-minX),height=Math.max(.1,maxY-minY),centerX=(minX+maxX)/2
  const label=(panel.id+' '+(panel.name||'')).toLowerCase()
  const namedBand=/(?:neck\s*band|neckband|collar|waist\s*band|waistband|cuff|binding|band)/i.test(label)
  const strip=panel.points.length<=8&&width/height>=5&&height<=160
  const namedSleeve=/(?:sleeve|manche)/i.test(label)
  const curvedCount=panel.points.filter(curved).length
  const looksSleeve=!namedBand&&!strip&&panel.points.length===5&&curvedCount>=2
  const type=namedBand||strip?'band':namedSleeve||looksSleeve?'sleeve':'body'
  let topIndex=0
  for(let i=1;i<panel.points.length;i++)if(panel.points[i].y<panel.points[topIndex].y)topIndex=i
  const info={panel,index,type,label,minY,width,height,centerX,topIndex,
    sideHint:type==='sleeve'?sideHint(panel,label,centerX):0,
    explicit3D:['offsetX','offsetY','offsetZ','rotation'].some(key=>Number.isFinite(panel[key]))}
  info.edges=panel.points.map((point,edge)=>{
    const start=sampleEdge(panel,edge,0),end=sampleEdge(panel,edge,1),mid=sampleEdge(panel,edge,.5)
    const dx=end.x-start.x,dy=end.y-start.y,length=edgeLength(panel,edge)
    const top=Math.max(start.y,end.y)<=minY+height*.14
    const bottom=Math.min(start.y,end.y)>=maxY-height*.14
    const crosswise=Math.abs(dx)>=Math.abs(dy)*1.25
    const centered=(Math.min(start.x,end.x)<=centerX&&Math.max(start.x,end.x)>=centerX)||Math.abs(mid.x-centerX)<=width*.16
    const outer=Math.abs(mid.x-centerX)>width*.18
    const yNorm=(mid.y-minY)/height
    const side=Math.abs(mid.x-centerX)<=width*.06?0:Math.sign(mid.x-centerX)
    return {panel:panel.id,panelRef:panel,panelInfo:info,edge,start,end,mid,length,top,bottom,crosswise,centered,outer,yNorm,side,
      order:index*1000+edge,role:'generic'}
  })
  const longest=Math.max(...info.edges.map(e=>e.length))
  for(const e of info.edges){
    if(type==='band'){
      e.role=e.length>=longest*.5?'band-long':'band-end'
    }else if(type==='sleeve'){
      const apex=e.edge===topIndex||(e.edge+1)%panel.points.length===topIndex
      e.role=e.bottom&&e.crosswise?'cuff':apex||e.yNorm<.45?'sleeve-cap':'sleeve-underarm'
    }else if(e.bottom&&e.crosswise&&e.centered)e.role='hem'
    else if(e.top&&e.centered)e.role=pattern.kind==='skirt'?'waist':pattern.kind==='custom'?'top':'neckline'
    else if(e.top&&e.outer&&['shirt','dress'].includes(pattern.kind))e.role='shoulder'
    else if(e.outer&&e.yNorm<.45&&['shirt','dress'].includes(pattern.kind))e.role='armhole'
    else if(e.outer)e.role='side'
    else if(e.top)e.role=pattern.kind==='skirt'?'waist':pattern.kind==='custom'?'top':'neckline'
    else if(e.bottom)e.role='hem'
  }
  return info
}

// A layout origin removes arbitrary drafting-sheet translation. Explicit
// offsets and rotation are in the same millimetre-based frame as pattern-fit.
function arrangedPoint(info,p){
  const panel=info.panel,center=panel.layout?.x??info.centerX,origin=panel.layout?.y??info.minY
  let x=p.x-center,y=origin-p.y,z=0
  const angle=(panel.rotation||0)*Math.PI/180,c=Math.cos(angle),s=Math.sin(angle)
  ;[x,z]=[c*x+s*z,c*z-s*x]
  return {x:x+(panel.offsetX||0),y:y+(panel.offsetY||0),z:z+(panel.offsetZ||0)}
}

function endpointGap(a,b){
  const as=arrangedPoint(a.panelInfo,a.start),ae=arrangedPoint(a.panelInfo,a.end)
  const bs=arrangedPoint(b.panelInfo,b.start),be=arrangedPoint(b.panelInfo,b.end)
  return Math.min(distance(as,bs)+distance(ae,be),distance(as,be)+distance(ae,bs))/2
}

function compatibility(a,b,frontBackOnly){
  const samePanel=a.panel===b.panel
  if(samePanel){
    if(frontBackOnly)return {blocked:'front-back-only'}
    const n=a.panelRef.points.length
    if((a.edge+1)%n===b.edge||(b.edge+1)%n===a.edge)return {blocked:'adjacent-edges-do-not-close-a-loop'}
    if(a.panelInfo.type==='sleeve'&&a.role==='sleeve-underarm'&&b.role==='sleeve-underarm')return {score:.96,kind:'sleeve-loop'}
    if(a.panelInfo.type==='band'&&a.role==='band-end'&&b.role==='band-end')return {score:.98,kind:'band-loop'}
    return {blocked:'same-panel-edges-are-not-a-loop'}
  }
  const opposite=a.panelRef.placement!==b.panelRef.placement&&
    ['front','back'].includes(a.panelRef.placement)&&['front','back'].includes(b.panelRef.placement)
  if(frontBackOnly&&(a.panelInfo.type!=='body'||b.panelInfo.type!=='body'||!opposite))return {blocked:'front-back-only'}
  if(a.panelInfo.type==='body'&&b.panelInfo.type==='body'){
    if(!opposite)return {blocked:'placement-mismatch'}
    if(a.role!==b.role||!['shoulder','side'].includes(a.role))return {blocked:'incompatible-roles'}
    if(a.side&&b.side&&a.side!==b.side)return {blocked:'opposite-lateral-sides'}
    return {score:a.role==='shoulder'?.98:.94,kind:a.role}
  }
  if(frontBackOnly)return {blocked:'incompatible-roles'}
  const types=new Set([a.panelInfo.type,b.panelInfo.type])
  if(types.has('body')&&types.has('sleeve')){
    const torso=a.panelInfo.type==='body'?a:b,sleeve=a.panelInfo.type==='sleeve'?a:b
    const roles=new Set([a.role,b.role])
    if(!roles.has('armhole')||!roles.has('sleeve-cap'))return {blocked:'incompatible-roles'}
    if(sleeve.panelInfo.sideHint&&torso.side&&sleeve.panelInfo.sideHint!==torso.side)return {blocked:'opposite-lateral-sides'}
    const leading=(sleeve.edge+1)%sleeve.panelRef.points.length===sleeve.panelInfo.topIndex
    const preferred=torso.panelRef.placement==='back'?!leading:leading
    return {score:.9+(preferred?.025:0)+(sleeve.panelInfo.sideHint&&torso.side?.04:0),kind:'armhole-cap'}
  }
  if(types.has('body')&&types.has('band')){
    const body=a.panelInfo.type==='body'?a:b
    const roles=new Set([a.role,b.role])
    if(!roles.has('band-long'))return {blocked:'incompatible-roles'}
    if(roles.has('neckline')||roles.has('waist')||roles.has('top'))return {score:.9,kind:body.role+'-band'}
    return {blocked:'incompatible-roles'}
  }
  if(types.has('sleeve')&&types.has('band')){
    const roles=new Set([a.role,b.role])
    if(roles.has('cuff')&&roles.has('band-long'))return {score:.9,kind:'cuff-band'}
  }
  return {blocked:'incompatible-roles'}
}

/**
 * Propose non-overlapping, full-edge seams. Both length tests must pass:
 * absolute mismatch <= toleranceMm and longer/shorter <= maxRatio.
 * allowFrontBackOnly restricts output to torso front/back shoulder and side
 * joins, disabling sleeve, band and same-panel loop suggestions.
 */
export function proposeSeams(pattern,{toleranceMm=8,maxRatio=1.08,allowFrontBackOnly=false}={}){
  options(toleranceMm,maxRatio)
  validatePattern(pattern)
  const panels=pattern.panels.map((panel,index)=>analyzePanel(pattern,panel,index))
  const edges=panels.flatMap(info=>info.edges),sewn=new Set()
  for(const seam of pattern.seams){
    if(seam.strength===0)continue
    for(const e of [seam.a,seam.b])sewn.add(edgeKey(e))
  }
  const skipped=[],warnings=[]
  let omitted=0
  const skip=(a,b,reason)=>{
    if(skipped.length<512)skipped.push({a:fullSpan(a),b:fullSpan(b),reason,
      lengthAMm:round(a.length),lengthBMm:round(b.length),mismatchMm:round(Math.abs(a.length-b.length))})
    else omitted++
  }
  const sorted=[...edges].sort((a,b)=>a.length-b.length||a.order-b.order),candidates=[]
  for(let i=0;i<sorted.length;i++)for(let j=i+1;j<sorted.length;j++){
    const first=sorted[i],second=sorted[j],mismatch=second.length-first.length
    if(mismatch>toleranceMm||second.length/first.length>maxRatio)break
    const [a,b]=first.order<=second.order?[first,second]:[second,first]
    const match=compatibility(a,b,allowFrontBackOnly)
    if(match.blocked){skip(a,b,match.blocked);continue}
    if(sewn.has(edgeKey(a))||sewn.has(edgeKey(b))){skip(a,b,'existing-seam-overlap');continue}
    const gap=endpointGap(a,b),longer=Math.max(a.length,b.length)
    const nearLimit=Math.max(40,toleranceMm*4,longer*.35)
    if(a.panel!==b.panel&&a.panelInfo.explicit3D&&b.panelInfo.explicit3D&&gap>nearLimit){
      skip(a,b,'endpoints-not-near-in-3d');continue
    }
    const lengthScore=1-Math.abs(a.length-b.length)/Math.max(1,toleranceMm,longer*(maxRatio-1))
    const useGap=a.panel===b.panel||a.panelInfo.type==='body'&&b.panelInfo.type==='body'||a.panelInfo.explicit3D||b.panelInfo.explicit3D
    const gapScore=a.panel===b.panel?1:useGap?Math.exp(-gap/Math.max(20,longer*.3)):.5
    candidates.push({a,b,gap,kind:match.kind,confidence:clamp(match.score*.7+lengthScore*.2+gapScore*.1,.05,.99)})
  }
  candidates.sort((a,b)=>b.confidence-a.confidence||a.gap-b.gap||a.a.order-b.a.order||a.b.order-b.b.order)
  const used=new Set(),selected=[]
  for(const candidate of candidates){
    const ka=edgeKey(candidate.a),kb=edgeKey(candidate.b)
    if(used.has(ka)||used.has(kb)){skip(candidate.a,candidate.b,'edge-already-matched');continue}
    used.add(ka);used.add(kb);selected.push(candidate)
  }
  selected.sort((a,b)=>a.a.order-b.a.order||a.b.order-b.b.order)
  const seams=selected.map(({a,b,confidence})=>({a:fullSpan(a),b:fullSpan(b),confidence:round(confidence),
    lengthAMm:round(a.length),lengthBMm:round(b.length),mismatchMm:round(Math.abs(a.length-b.length))}))
  if(sewn.size)warnings.push(sewn.size+' edge(s) already have active seams and were left unchanged.')
  if(!seams.length)warnings.push('No new compatible full-edge seams were found.')
  if(seams.some(s=>s.confidence<.7))warnings.push('Review low-confidence proposals before applying them.')
  const band=edges.some(e=>e.role==='band-long'),neck=edges.some(e=>e.role==='neckline')
  const neckJoin=selected.some(s=>s.kind==='neckline-band')
  if(band&&neck&&!neckJoin)warnings.push('Necklines needing split spans or M:N sewing were not auto-sewn; add those spans manually.')
  if(omitted)warnings.push(omitted+' additional skipped pair(s) were omitted from the report.')
  return {seams,skipped,warnings}
}

// Convert an arc distance on a directed span to an absolute edge parameter.
function parameterAtLength(panel,s,length){
  const start=s.start??0,end=s.end??1
  let lo=0,hi=1
  for(let i=0;i<42;i++){
    const t=(lo+hi)/2,value=edgeLength(panel,s.edge,start,mix(start,end,t))
    if(value<length)lo=t;else hi=t
  }
  return mix(start,end,(lo+hi)/2)
}

function adjustment(note){
  return {type:'adjust-control',note}
}

/** Return only existing seams outside both requested length tolerances. */
export function seamMismatches(pattern,{toleranceMm=4,maxRatio=1.06}={}){
  options(toleranceMm,maxRatio)
  validatePattern(pattern)
  const byId=new Map(pattern.panels.map(panel=>[panel.id,panel])),result=[]
  for(const [index,seam] of pattern.seams.entries()){
    const a=span(seam.a),b=span(seam.b),pa=byId.get(a.panel),pb=byId.get(b.panel)
    const la=edgeLength(pa,a.edge,a.start,a.end),lb=edgeLength(pb,b.edge,b.start,b.end)
    const mismatch=Math.abs(la-lb),longer=Math.max(la,lb),shorter=Math.min(la,lb),ratio=longer/shorter
    if(mismatch<=toleranceMm&&ratio<=maxRatio)continue
    const side=la>lb?'a':'b',longSpan=side==='a'?a:b,longPanel=side==='a'?pa:pb
    let fix
    if(ratio>=1.5){
      const fraction=shorter/longer,t=parameterAtLength(longPanel,longSpan,shorter)
      fix={type:'split-longer-edge',side,panel:longSpan.panel,edge:longSpan.edge,fraction:round(fraction,6),t:round(t,6),
        note:'Split the longer edge at t '+round(t,6)+' (arc fraction '+round(fraction,6)+'); sew the directed first part to the shorter span.'}
    }else{
      const samePanel=a.panel===b.panel,step=panelSpacing(pattern,longPanel)
      const maxCount=Math.min(64,Math.floor(longer/(4*step)))
      if(samePanel)fix=adjustment('Ease cannot gather two spans on the same panel. Adjust the longer edge control or endpoints, or split it into separately sewn spans.')
      else if(pattern.pleats)fix=adjustment('Seam ease is incompatible with block pleats. Adjust the longer quadratic control or endpoints, or remove the pleats before gathering.')
      else if(maxCount<1)fix=adjustment('The longer span is too short for its particle spacing. Adjust its quadratic control/endpoints or reduce panel.spacing before adding ease.')
      else{
        const count=clamp(Math.round(mismatch/Math.max(1,step))||1,1,maxCount)
        const reach=Math.min(500,Math.max(5,2*step,Math.ceil(mismatch)))
        fix={type:'ease',side,count,reach,profile:'soft',
          note:'Gather '+side.toUpperCase()+' onto the shorter span with '+count+' fold(s) and '+reach+' mm reach; verify the resulting density and drape.'}
      }
    }
    result.push({index,a,b,lengthAMm:round(la),lengthBMm:round(lb),mismatchMm:round(mismatch),ratio:round(ratio,6),
      longerSide:side,suggestedFix:fix.type,fix,...(seam.ease?{gathered:true}:{})})
  }
  return result
}

/** Apply proposal seams (or a proposeSeams report) without mutating the input. */
export function sewWithMismatches(pattern,seams){
  if(!pattern||typeof pattern!=='object')throw new TypeError('A pattern object is required.')
  const additions=Array.isArray(seams)?seams:seams?.seams
  if(!Array.isArray(additions))throw new TypeError('Supply a seam array or a proposeSeams report.')
  const draft=structuredClone(pattern)
  draft.seams=[...(draft.seams??[]),...structuredClone(additions)]
  draft.pins??=[]
  const result=normalizePattern(draft,draft.kind??'custom',true)
  validatePattern(result)
  return result
}
