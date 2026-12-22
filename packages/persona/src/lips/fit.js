import {solve} from '../app/auto-align/solve.js'
import {sliders,adjusted,protectedPoints,displaced,motionGuard} from '../precision/solve/parameters.js'
import {folded} from '../precision/solve/step.js'
import {allExpressionPresets} from '../head/catalog.js'
import {lipProjection} from './fit-projection.js'
export {projectLips} from './fit-projection.js'

const clamp=(v,lo,hi)=>Math.max(lo,Math.min(v,hi))
const average=a=>a.reduce((s,v)=>s+v,0)/a.length
const broad=new Set(['bow','upperArc','upperEdge','lowerEdge','sealArc','lowerPadLip','cornerRise','upperCentrePad'])
const split=new Set(['bow','upperArc','upperEdge','lowerEdge','lowerPadLip','cornerRise','upperWingPad','lipCornerTaper','upperInnerRoll','lowerInnerRoll'])

// Inspect a narrow band crossing the centre of the lower rim. A shelf
// often has a brighter lip above, a short shadow, then brighter skin.
// Treat this as a weak shape prior, never a physical depth measurement.
export function reliefHints(image,t){
  if(!image?.data||t.innerLower.length!==t.lower.length)return {}
  const sample=(x,y)=>{
    x=Math.round(x);y=Math.round(y)
    if(x<0||y<0||x>=image.width||y>=image.height)return NaN
    const i=(x+image.width*y)*4
    return image.data[i]*.26+image.data[i+1]*.66+image.data[i+2]*.08
  }
  const evidence=[],volume=[]
  const [x0,y0]=t.upper[0],[x1,y1]=t.upper.at(-1)
  const width2=(x1-x0)**2+(y1-y0)**2
  for(const [i,[x,y]] of t.lower.entries()){
    const frac=i/(t.lower.length-1)
    if(frac<.26||frac>.74)continue
    const [u,v]=t.innerLower[i],h=y-v
    if(h<6)continue
    volume.push(((x1-x0)*h-(y1-y0)*(x-u))/width2)
    const band=k=>average([-.05,0,.05].map(s=>sample(x+(k+s)*(x-u),y+(k+s)*h)))
    const shadow=band(.17)
    const edge=Math.min(band(-.32)-shadow,band(.62)-shadow)
    if(Number.isFinite(edge))evidence.push(clamp((edge-8)/42,0,1))
  }
  if(volume.length<3)return {}
  // For unusually thick bands prefer a broad roll over an elongated,
  // flat surface. This bias is deliberately bounded and editable.
  const shelf=evidence.length>=3?average(evidence):0
  const full=clamp((average(volume)-.16)/.13,0,1)
  return {lowerShelf:shelf*78,lowerUndercut:shelf*62,lowerConvexity:shelf*22+full*50,
    lowerPairPad:full*48,upperConvexity:full*32}
}

function differences(head){
  return sliders(head).filter(c=>c.region==='Lips'&&split.has(c.key)).map(({key})=>{
    const l=head.anatomy?.left?.[key]??0,r=head.anatomy?.right?.[key]??0
    return {key,lo:Math.max(-18,-100-l,r-100),hi:Math.min(18,100-l,r+100),set(h,d){
      const a=h.anatomy??={}
      a.left??={}
      a.right??={}
      a.left[key]=l+d
      a.right[key]=r-d
    }}
  })
}
function channels(head,coarse,portrait,rounded){
  return sliders(head).filter(c=>{
    if(c.region==='Mouth')return c.key!=='mouthDepth'&&(portrait||!['mouthWidth','mouthHeight'].includes(c.key))
    if(c.region!=='Lips'||c.key==='philtrum')return false
    if(!rounded&&['sealWing','bowNotch'].includes(c.key))return false
    if(!portrait&&['lipSpan','cornerSpan','lipLevel'].includes(c.key))return false
    return !coarse||broad.has(c.key)
  }).map(c=>{
    const range=c.key==='cornerLift'?55:73
    return {...c,lo:Math.max(c.lo,-range),hi:Math.min(c.hi,range)}
  })
}
function setting(h,key){
  return ((h.anatomy?.left?.[key]??0)+(h.anatomy?.right?.[key]??0))*.5
}
function cameraParams(){
  return [{key:'yaw',lo:-95,hi:95},{key:'pitch',lo:-90,hi:90}]
}

export async function fitLips({data,head,rig=data.head,trace,image,measure,asymmetry=false,expression=true,signal,progress=()=>{}}){
  const abort=()=>{if(signal?.aborted)throw new DOMException('Lip fit cancelled','AbortError')}
  abort()
  const {project,portrait}=lipProjection(rig,trace)
  const base=structuredClone(head)
  const pose=h=>rig.apply({positions:data.anchor},h).positions
  const reference=pose(base).slice(),pins=protectedPoints(rig,base)
  const safe=motionGuard(rig,data,base,true),hints=reliefHints(image,trace)
  const expr=typeof base.expression==='string'?allExpressionPresets[base.expression]?.values:base.expression
  const jaw=expr?.jawOpen??0
  const opening=trace.innerUpper.some((p,i)=>trace.innerLower[i]?.[1]>p[1]+.5)
  const full=clamp((hints.lowerPairPad||0)/36,0,1)
  const rounded=opening||full>.45
  // Compare the central opening with the outer quarters. Normalize by
  // the centre gap so a smile does not receive the same hold as a pout.
  const gaps=trace.innerUpper.map((p,i)=>Math.max(0,(trace.innerLower[i]?.[1]??p[1])-p[1]))
  const at=t=>gaps[Math.round(t*(gaps.length-1))]
  const centre=average([at(.4375),at(.5),at(.5625)])
  const wing=average([at(.125),at(.1875),at(.8125),at(.875)])
  const hold=clamp((.61-wing/Math.max(1,centre))/.31,0,1)
  // A small central dip is easy to miss after smoothing the observed
  // outline. Compare neighbouring slopes in the roll-corrected frame.
  const upper=trace.upper,n=upper.length-1,k=Math.max(1,Math.round(.125*n))
  const width=Math.hypot(upper[n][0]-upper[0][0],upper[n][1]-upper[0][1])
  const level=([x,y])=>(y*(upper[n][0]-upper[0][0])-x*(upper[n][1]-upper[0][1]))/(width*width)
  let dip=0
  for(let i=Math.max(k,Math.floor(.41*n));i<=Math.min(n-k,Math.ceil(.59*n));i++){
    dip=Math.max(dip,level(upper[i])-.5*(level(upper[i-k])+level(upper[i+k])))
  }
  const bow=clamp(dip/.009,0,1)
  if(rounded){
    // Rounded tissue needs forward volume and a little support behind
    // both upper wings. A purely frontal fit often thins both wings to
    // compensate for camera pitch, even on a very full mouth.
    const round=opening ? .65 : full
    hints.upperConvexity=round*51
    hints.lowerConvexity=round*55
    hints.upperWingPad=round*22
    hints.upperCentrePad=round*32
    hints.lowerCleft=round*4
    hints.bowNotch=opening?90*bow:0
    if(opening){
      hints.lipPeak=75*hold
      hints.lipCornerTaper=12*hold
      hints.upperCentrePad=50*hold
    }
    hints.bow=0
  }
  const allowJaw=expression&&(opening||jaw>0)&&!Object.keys(base.rawExpression??{}).some(k=>k.replace(/^CTRL_expressions\./,'')==='jawOpen')
  // The editor can weld the face to a different body and head frame.
  // Rebase cheap local derivatives once per stage. Score and display
  // each accepted stage with the fully evaluated character.
  let observed=measure?measure(base):reference
  // A parted mouth can have sealed corners. The jaw alone opens too
  // much of the seam in that case. Let the rig round and purse the lips
  // independently, without changing existing raw animation channels.
  const shaping=allowJaw&&opening&&!Object.keys(base.rawExpression??{}).some(k=>/mouth/i.test(k))
    ? ['funnel','purse','lipContact'] : []
  const initial=project(observed)
  let current={head:base,yaw:0,pitch:0,x:{}},last=initial
  let yielded=0
  async function notify(msg){
    abort()
    if(msg)await progress(msg)
    if(performance.now()-yielded>45){
      await new Promise(resolve=>setTimeout(resolve,0))
      yielded=performance.now()
    }
    abort()
  }
  // Guard all edits relative to the snapshot. When opening the mouth,
  // compare triangles against the unedited character in the same pose.
  function valid(s,p){
    if(pins.some(i=>displaced(reference,p,i)))return false
    const like=s.head.expression===base.expression?reference:pose({...base,expression:s.head.expression})
    return !folded(data.triangles,like,p)&&safe(s.head)
  }
  async function stage(name,coarse,splitSides=false){
    const from=current
    let offset
    if(measure){
      const local=pose(from.head)
      offset=new Float32Array(24049*3)
      for(let i=0;i<offset.length;i++)offset[i]=observed[i]-local[i]
    }
    const fields=splitSides?differences(from.head):channels(base,coarse,portrait,rounded)
    const params=splitSides?fields:[...fields,...cameraParams()]
    if(!splitSides&&allowJaw)params.push({key:'jaw',lo:-jaw/.005,hi:opening?(Math.max(jaw,.55)-jaw)/.005:0})
    if(!splitSides)for(const key of shaping){
      const scale=key==='lipContact' ? .02 : .005,limit=key==='lipContact'?1:.12
      params.push({key,lo:0,hi:Math.min(limit,Math.max(0,1-(expr?.[key]??0)))/scale,scale})
    }
    const prior=splitSides?undefined:current.x
    const start=params.map(p=>prior?.[p.key]??0)
    const change=x=>{
      const h=adjusted(splitSides?from.head:base,fields,x.slice(0,fields.length))
      if(splitSides)return {...from,head:h}
      const values=Object.fromEntries(params.map((p,i)=>[p.key,x[i]]))
      if(values.jaw||shaping.some(key=>values[key])){
        h.expression={...expr}
        if(values.jaw)h.expression.jawOpen=clamp(jaw+.005*values.jaw,0,1)
        for(const {key,scale} of params)if(scale&&values[key])h.expression[key]=clamp((expr?.[key]??0)+scale*values[key],0,1)
      }
      return {head:h,yaw:values.yaw*.005,pitch:values.pitch*.003,x:values}
    }
    const evaluate=s=>{
      const p=pose(s.head),report=project(p,s,offset)
      const residual=report.residual
      if(!portrait){
        // A crop has no scale or height reference outside the mouth.
        // Suppress changes in span and centre caused by overlapping lobes.
        const dx=i=>1000*(p[3*i]-reference[3*i])
        residual.push(1.8*(dx(6135)-dx(12074)),1.8*(dx(6135)+dx(12074)))
      }
      if(rounded){
        for(const k of ['upperLip','lowerLip'])residual.push(.116*Math.min(0,(s.x[k]||0)+16))
        if(opening){
          residual.push(17*s.pitch)
          // The solver adds to the initial pose in steps of .02.
          // Count existing contact toward the target on repeated fits.
          if(shaping.length)residual.push(.8*((s.x.lipContact||0)+50*(expr?.lipContact||0)-48*hold))
          residual.push(.23*bow*Math.min(0,(s.x.bow||0)-16))
        }
        residual.push(.07*Math.max(0,Math.abs(s.x.cornerLift||0)-30))
      }
      if(!coarse)for(const [key,goal] of Object.entries(hints)){
        const original=setting(base,key)
        residual.push((rounded ? .095 : .073)*(setting(s.head,key)-(goal>0?Math.max(original,goal):original)))
      }
      for(const i of pins)for(let j=3*i;j<3*i+3;j++)residual.push(40000*(p[j]-reference[j]))
      return {model:p,residual}
    }
    const iterations=splitSides?4:coarse?5:8
    let shown=-1
    const result=await solve({params,initial:start,iterations,refresh:3,quantum:.5,probe:3,penalty:splitSides?.008:.00065,change,valid},evaluate,async iteration=>{
      const fresh=iteration!==shown
      shown=iteration
      await notify(fresh?name+' · '+Math.min(iteration+1,iterations)+' / '+iterations:null)
    })
    const positions=(measure||pose)(result.state.head)
    const next=project(positions,result.state)
    if(next.error<=last.error+1e-6){
      observed=positions
      current=result.state
      last=next
    }
  }
  await stage('Fitting mouth shape',true)
  await stage('Refining lip curves',false)
  if(asymmetry)await stage('Checking left and right',false,true)
  abort()
  return {head:current.head,before:initial.error,after:last.error,lines:last.lines,view:last.view,placement:last.placement}
}
