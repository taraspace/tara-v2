import {createReferenceArmPoser,referenceArmPose,sideArmPoseAvailable} from './reference-arm-pose.js'
import {contourControls} from '../epic/contour.js'
import {proportions} from '../epic/proportions.js'
import {button,pressed,span,div,clamp,attr,h} from './ui.js'
import {drawingQuality} from './auto-align/drawing-quality.js'
import {edgeSamples,outlineRows} from './auto-align/outline.js'
import {fitProfile,profileControls,survey} from './auto-align/fit-profile.js'
import {supportFeet} from './auto-align/contact.js'
import {pinned} from './fit-targets.js'
import {gluteControls} from '../epic/glutes.js'
import {breastControls} from '../epic/breasts.js'
import {isRigged} from '../rig/schema.js'

const color=e=>e.gap==null?'#adafb5':Math.abs(e.gap)<=4?'#51dfac':e.gap>0?'#ff695c':'#50bbff'
const percent=x=>Number.isFinite(x)?(100*x).toFixed(1)+'%':'—'
const signature=s=>JSON.stringify([s.detail,s.angles,s.targets,s.pose,s.fittedArms,s.translations,s.amount,s.custom,s.look.renderStyle,s.look.animeFace,s.look.shade,s.look.sideArmPose,s.head?.expression,s.digits,s.sourceRaw,s.correctives,s.blend])

function overlapTable(columns){
  const head=attr(h('th','','Overlap'),{scope:'col'})
  const headers=columns.map(c=>{
    const th=attr(h('th','',c.angle,c.pose&&span('',c.pose)),{scope:'col'})
    if(c.active)th.setAttribute('aria-current','true')
    return th
  })
  const rows=h('tbody')
  function add(label,value,cls='',part){
    const cells=columns.map(c=>{
      const cell=h('td','',percent(value(c)))
      if(part&&c.angle!=='Side')cell.title='Left '+percent(c['left'+part])+' · Right '+percent(c['right'+part])
      return cell
    })
    rows.append(h('tr',cls,attr(h('th','',label),{scope:'row'}),cells))
  }
  if(columns.some(c=>Number.isFinite(c.before)))add('Before fit',c=>c.before)
  add('Full body',c=>c.full,'outline-total')
  const bands=['Head','Neck','Chest','Pelvis','Legs','Feet']
  bands.forEach((name,i)=>add(name,c=>c.bands[i]))
  add('Hand',c=>c.hand,'outline-crop','Hand')
  add('Fingers',c=>{
    if(c.angle==='Side')return c.fingers
    const sides=[c.leftFingers,c.rightFingers].filter(Number.isFinite)
    return sides.length?sides.reduce((a,b)=>a+b)/sides.length:null
  },'','Fingers')
  if(columns.some(c=>Number.isFinite(c.wrist)))add('Wrist',c=>c.wrist)
  return attr(h('table','outline-quality',h('thead','',h('tr','',head,headers)),rows),
    {'aria-label':'Silhouette overlap by view and region'})
}

function limits(detail){
  const list=proportions.filter(p=>[p.min,p.max].includes(detail.proportions?.[p.id])).map(p=>p.label)
  for(const c of contourControls)if(c.id!=='backBlend'&&[c.min,c.max].includes(detail.localContours?.[c.id]))
    list.push(c.group+' · '+c.label)
  for(const [id,[label,min,max]] of Object.entries(survey)){
    if([min,max].includes(detail.survey?.[id]))list.push(label)
  }
  for(const [region,controls] of [['glutes',gluteControls],['breasts',breastControls]]){
    for(const c of controls)if(['left','right'].some(side=>[c.min,c.max].includes(detail[region]?.[side]?.[c.id])))
      list.push(region+' '+c.label.toLowerCase())
  }
  return list
}

export function referenceOutline(ctx,pairs,inspect){
  let views,rows,edges,preview,drag,project,refs,bodyKey,skipped,first,release,alternate,style,pose
  const toggle=button('Outline',()=>views?clear():inspect(),'Activity','secondary small ref-auto','Measure the aligned photos without changing the body')
  const status=span('outline-message'),summary=span('outline-summary')
  const accept=button('Apply',apply,'Check','primary small')
  const reject=button('Discard',discard,'X','secondary small')
  const details=document.createElement('details')
  const title=document.createElement('summary')
  title.textContent='Fit details'
  const info=attr(div('outline-info'),{tabindex:0,'aria-label':'Fit measurements',role:'region'})
  details.append(title,info)
  let renderInfo
  function fillDetails(){
    if(!details.open||!renderInfo)return
    renderInfo()
    renderInfo=null
  }
  details.ontoggle=fillDetails
  const line=div('outline-toolbar',summary,details)
  const legend=div('outline-legend',...['Match','Outside','Inside','Uncertain'].map((name,i)=>{
    const el=span('',name)
    el.style.setProperty('--dot',color({gap:[0,10,-10,null][i]}))
    return el
  }))
  const tuning=div('outline-tuning')
  const panel=div('outline-panel',line,div('outline-toolbar',legend,status,accept,reject),tuning)
  const referenceKey=()=>JSON.stringify(pairs.map(p=>p.item()))
  function clear(){
    release?.()
    release=pose=null
    views=rows=edges=drag=preview=project=first=null
    renderInfo=null
    details.open=false
    info.replaceChildren()
    tuning.replaceChildren()
    panel.hidden=true
    pressed(toggle,false)
    for(const pair of pairs){
      pair.outline?.replaceChildren()
      pair.painted=null
    }
  }
  clear()
  function show(next,results=[],skip=[],dispose){
    if(toggle.hidden){dispose?.();return}
    release?.()
    release=dispose
    style=styleKey()
    views=next;project=ctx.s;refs=referenceKey();skipped=skip
    first=results.find(r=>r.before)?.before
    info.scrollTop=0
    panel.hidden=false;pressed(toggle,true)
    update()
  }
  const styleKey=()=>[ctx.s.look.renderStyle,ctx.s.look.animeFace,ctx.s.look.shade,ctx.s.look.drawingFit].join('/')
  // A disabled but available pose can still be compared in Fit details.
  const sidePose=()=>sideArmPoseAvailable(ctx)?!!referenceArmPose(ctx.s):null
  function update(){
    alternate=sidePose()
    const side=views.find(v=>v.side&&v.usePose)
    if(side){
      if(alternate)pose??=createReferenceArmPoser(ctx.body)
      side.usePose(alternate?m=>pose(ctx.s,m):null)
    }
    rows=outlineRows(ctx.body,ctx.model,views)
    edges=edgeSamples(rows)
    bodyKey=signature(ctx.s)
    const scores=views.map(v=>v.score(ctx.model))
    const labels=views.map((v,i)=>v.angle+(v===side&&alternate?' (posed)':'')+' '+(first?.[i]!=null?percent(first[i])+' → ':'')+percent(scores[i]))
    summary.textContent=labels.join('  ·  ')
    const blocked=ctx.body.controls.filter(c=>pinned(ctx.s,c.id)).map(c=>c.label)
    const bounds=limits(ctx.s.detail)
    const warnings=[...skipped]
    const drawings=views.some(v=>v.cuts)
    if(drawings){
      warnings.push('One body is fitted across all drawings. Overlapping limbs can hide an edge.')
      if(side&&alternate!=null)warnings.push(alternate?'Side shows the fitted arm and finger pose.':'Side shows the shared pose.')
      if(views.some(v=>v.camera?.animeFit))warnings.push('Estimated camera angles affect the silhouette scores. Use the reference camera controls to inspect or reset them.')
    }
    if(!views.some(v=>v.angle==='Side'))warnings.push('Add Side to measure depth.')
    const rejected=views.reduce((sum,v)=>sum+v.rejected.length,0)
    if(rejected)warnings.push('Excluded '+rejected+' arm sections that crossed other body regions.')
    if(!ctx.s.custom&&!drawings)warnings.push('Enable Humanoit sculpt to adjust the body profile.')
    if(views.length<2)warnings.push('Only one view is checked.')
    const pitch=views.map(v=>v.lens?.pitch??0)
    if(Math.max(...pitch)-Math.min(...pitch)>8)warnings.push('Camera pitch differs by over 8°. Check alignment before shaping.')
    if(bounds.length)warnings.push('At limit · '+bounds.join(', '))
    if(blocked.length)warnings.push('Pinned · '+blocked.join(', '))
    title.textContent='Fit details'+(warnings.length?' ('+warnings.length+')':'')
    // Regional rasterization and hand tracing are intentionally lazy. A
    // closed panel can skip many updates and only measures the latest one.
    renderInfo=()=>{
      const notes=div('outline-notes',...views.map((v,i)=>{
        const sample=edges.filter(e=>e.view===v&&e.gap!=null)
        const gap=sample.length?(sample.reduce((a,e)=>a+Math.abs(e.gap),0)/sample.length).toFixed(1)+' mm':'Unknown'
        const camera=!drawings?'':v.camera?.animeFit?'Calibrated camera · ':v.camera?'Manual camera · ':'Original camera · '
        return div('',v.angle+' · '+gap+' mean gap · '+sample.length+' edges · '+camera+(v.lens?.ortho===false?v.lens.focal+' mm':'Ortho')+' · pitch '+pitch[i]+'°')
      }))
      if(drawings){
        const columns=drawingQuality(ctx.body,views,ctx.model)
        columns.forEach((c,i)=>{c.before=first?.[i]})
        if(side&&alternate!=null){
          const i=views.indexOf(side)
          Object.assign(columns[i],{pose:'Shared',active:!alternate})
          pose??=createReferenceArmPoser(ctx.body)
          const state=alternate?ctx.s:{...ctx.s,look:{...ctx.s.look,sideArmPose:true}}
          const [fitted]=drawingQuality(ctx.body,[side],pose(state,ctx.model))
          columns.splice(i+1,0,{...fitted,pose:'Fitted',active:alternate})
        }
        notes.append(div('','Overlap is the intersection divided by the union of both silhouettes. Head through feet use horizontal bands.'),
          div('','Hand and finger scores use local crops. Front and back average the measured sides. A dash means no measurement.'))
        if(first)notes.append(div('','Before fit shows the original full-body overlap with the shared pose.'))
        info.replaceChildren(overlapTable(columns),notes)
      }else info.replaceChildren(notes)
      notes.append(...warnings.map(s=>div('',s)),div('',drawings?'Check finger spacing and palm depth in Hands.':'Check Palm thickness under Body → Sculpt → Landmark offsets.'),div('','Gaps compare silhouettes. Fabric and hidden edges can mislead the fit.'))
    }
    fillDetails()
    discard()
  }
  function sync(enabled){
    toggle.hidden=!enabled||ctx.body.engine!=='epic'||ctx.fixed||isRigged(ctx.s)
    if(!views)return
    if(toggle.hidden||project!==ctx.s||referenceKey()!==refs||ctx.motion.active||style!==styleKey())return clear()
    if(!ctx.pending&&!ctx.loading&&(signature(ctx.s)!==bodyKey||alternate!==sidePose()))update()
  }
  function discard(){
    drag=preview=null
    tuning.replaceChildren()
    accept.hidden=reject.hidden=true
    legend.hidden=false
    status.textContent='Drag a dot to preview a change'
    ctx.stage.render()
  }
  function apply(){
    if(accept.disabled||!preview||ctx.loading||ctx.pending||ctx.s!==project||isRigged(ctx.s)||ctx.fixed||signature(ctx.s)!==bodyKey||referenceKey()!==refs)return clear()
    const detail=preview.detail
    ctx.edit(s=>{s.detail=detail},'commit',{panel:true})
    if(views&&bodyKey!==signature(ctx.s))update()
  }
  function paint(pair){
    if(!views||ctx.pending){if(pair.outline?.childElementCount)pair.outline.replaceChildren();return}
    const svg=pair.outline
    if(!svg)return
    const {unit,cx,floor}=pair
    const last=pair.painted
    if(!drag&&last&&svg.childElementCount&&last.edges===edges&&last.preview===preview&&
      last.unit===unit&&last.cx===cx&&last.floor===floor)return
    pair.painted=drag?null:{edges,preview,unit,cx,floor}
    const x=p=>(cx+p.x*unit).toFixed(1),y=p=>(floor-p.y*unit).toFixed(1)
    const items=[]
    for(const [i,e] of edges.entries()){
      if(e.view.key!==pair.key)continue
      const p=e.position,q=e.target,c=color(e)
      if(q)items.push('<path stroke="'+c+'" d="M'+x(p)+' '+y(p)+'L'+x(q)+' '+y(q)+'"/>')
      items.push('<circle data-index="'+i+'" cx="'+x(p)+'" cy="'+y(p)+'" r="3" fill="'+c+'"/>')
    }
    for(const e of preview?.edges??[]){
      if(e.view.key===pair.key&&e.gap!=null)items.push('<circle cx="'+x(e.position)+'" cy="'+y(e.position)+'" r="2" fill="white"/>')
    }
    if(drag?.pair===pair){
      const {axis,position:p}=drag.edge
      const q={x:p.x+drag.distance*axis.nx,y:p.y+drag.distance*axis.ny}
      items.push('<path stroke="white" stroke-width="2" d="M'+x(p)+' '+y(p)+'L'+x(q)+' '+y(q)+'"/>')
    }
    svg.innerHTML=items.join('')
  }
  // Deltas use the original control values, including independent left
  // and right baselines. A preview never enters history until Apply.
  function tune(edge,fit){
    const state=ctx.snapshot(),controls=profileControls(state,edges,edge)
    const before=views.map(v=>v.score(ctx.model))
    const support=supportFeet(ctx.body,ctx.model,views)
    const values=controls.params.map(p=>fit?.info.edits.find(e=>e.path===p.path)?.delta??0)
    const check=()=>{
      if(!views||project!==ctx.s||ctx.pending||ctx.loading)return
      const candidate=controls.change(values.map((d,i)=>d/controls.params[i].unit))
      try{
        const m=ctx.fitIdentity(false,candidate)
        const after=views.map(v=>v.score(m))
        const loss=views.filter((v,i)=>after[i]!=null&&after[i]<before[i]-.002)
        const invalid=!support.valid(m)||loss.length>0
        preview={detail:candidate.detail,edges:edgeSamples(outlineRows(ctx.body,m,views))}
        status.textContent=invalid?(loss.length?'Check '+loss.map(v=>v.angle).join(' and ')+' · Outline loss exceeds 0.2 points':'Check foot contact'):
          edge.region+' · White preview · '+after.map((n,i)=>views[i].angle+' '+percent(n)).join('  ')
        accept.disabled=invalid||!values.some(Boolean)
      }catch(error){
        accept.disabled=true
        ctx.error(error)
      }finally{ctx.draw()}
    }
    tuning.replaceChildren(...controls.params.map((c,i)=>{
      const input=attr(h('input'),{type:'range',min:c.min,max:c.max,step:c.step,'aria-label':c.label+' adjustment'})
      const label=span('outline-delta')
      input.value=values[i]
      function read(){
        const v=values[i]=+input.value
        label.textContent=(v>0?'+':'')+v+c.suffix
        label.classList.toggle('at-limit',v===c.min||v===c.max)
      }
      read()
      input.oninput=()=>{read();accept.disabled=true}
      input.onchange=check
      return h('label','',span('',c.label),input,label)
    }))
    status.textContent=edge.region+(fit?' · White preview · Adjust or apply':' · Adjust a slider to preview')
    accept.hidden=reject.hidden=false
    accept.disabled=!fit
    preview=fit??{detail:state.detail,edges:[]}
    ctx.stage.render()
  }
  function bind(pair){
    const svg=pair.outline=document.createElementNS('http://www.w3.org/2000/svg','svg')
    svg.setAttribute('class','outline-layer')
    pair.top.append(svg)
    const hit=e=>edges?.[e.target.dataset.index]
    svg.onpointerdown=e=>{
      const edge=hit(e)
      if(!edge||e.button!==0||!e.isPrimary||ctx.pending||ctx.loading)return
      e.stopPropagation();e.preventDefault()
      if(preview)return
      if(edge.gap==null){status.textContent='Uncertain edge · Check photo coverage and camera';return}
      const controls=profileControls(ctx.s,edges,edge)
      const names=controls.params.map(p=>p.label)
      legend.hidden=true
      status.textContent=edge.region+' · '+Math.abs(edge.gap).toFixed(1)+' mm '+(edge.gap<0?'inside':'outside')+' · '+names.join(', ')
      if(!names.length){
        status.textContent=edge.region+(ctx.s.custom?' · No supported adjustment here. Check Side coverage and control limits.':' · Enable Body → Sculpt to adjust this region.')
        return
      }
      svg.setPointerCapture(e.pointerId)
      drag={edge,pair,x:e.clientX,y:e.clientY,distance:0}
    }
    svg.onpointermove=e=>{
      if(drag?.pair!==pair||!svg.hasPointerCapture(e.pointerId))return
      const {nx,ny}=drag.edge.axis
      drag.distance=clamp(((e.clientX-drag.x)*nx-(e.clientY-drag.y)*ny)/pair.unit,-.035,.035)
      paint(pair)
    }
    svg.onpointercancel=()=>{if(drag)discard()}
    svg.onpointerup=async e=>{
      if(drag?.pair!==pair||!svg.hasPointerCapture(e.pointerId))return
      const {edge,distance}=drag
      drag=null
      if(Math.abs(distance)<.001)return tune(edge)
      const source=views
      const result=await ctx.task('Checking '+edge.region.toLowerCase()+' across views…',async()=>{
        const state=ctx.snapshot(),support=supportFeet(ctx.body,ctx.model,source)
        const baseline=source.map(v=>v.score(ctx.model))
        try{
          await new Promise(r=>setTimeout(r,0))
          const fit=await fitProfile(ctx,state,source,baseline,support,()=>{},{...edge,distance,rows})
          if(!fit)return
          const m=ctx.fitIdentity(false,fit.state)
          return {detail:fit.state.detail,edges:edgeSamples(outlineRows(ctx.body,m,source)),info:fit.info}
        }finally{ctx.draw()}
      })
      if(source!==views)return
      tune(edge,result)
      if(!result)status.textContent='No safe change · Try a smaller adjustment'
    }
  }
  for(const p of pairs)bind(p)
  return {toggle,panel,clear,sync,show,paint,escape(){
    if(!views)return false
    if(preview||drag)discard()
    else clear()
    return true
  }}
}
