import {isRigged} from '../rig/modes.js'
import './digit-measure.css'
import {checkFingerNails} from './finger-nail-check.js'
import {measureExtremity,measurementCSV,sampleMetric,solveMeasurement,markerPosition} from '../extremities/measure.js'
import {h,div,span,button,attr,toggle,choose,info,titleRow,fmt,download,slug} from './ui.js'

const names=['Length','Width','Depth']
const sideNames=[['left','Left'],['both','Mirrored'],['right','Right']]
const report=(ctx,area,side)=>measureExtremity(ctx.body,ctx.model,area,side)
const all=rep=>[...rep.overall,...rep.rows.flatMap(r=>Object.values(r.metrics))]
const find=(rep,id)=>all(rep).find(x=>x.id===id)
const selected=(ctx,area)=>ctx.measureDigit?.[area]||(area==='Hands'?'middleLength':'bigtoeLength')
const active=ctx=>ctx.side==='right'?'right':'left'
export function digitSamples(ctx,force=false){
  if(ctx.sub!=='Measure'||!['Hands','Feet'].includes(ctx.tab)||ctx.s.engine!=='epic'||!force&&ctx.showDigitOverlay===false)return []
  const m=ctx.stage?.model||ctx.model
  if(!m?.joints||!ctx.model?.restJoints)return []
  const area=ctx.tab,id=selected(ctx,area)
  const sides=ctx.side!=='both'?[ctx.side]:ctx.crop==='hands'?['left']:['left','right']
  return sides.flatMap(side=>{
    const r=report(ctx,area,side),v=find(r,id)
    if(!v?.path?.length||v.mm==null)return []
    return [{side,id,mm:v.mm,points:v.path.map(k=>markerPosition(m,k).toArray())}]
  })
}
function assign(settings,id,side,value){
  const digits=settings.digits
  if(side==='both'){
    delete digits.left[id];delete digits.right[id]
    if(value===0)delete digits[id];else digits[id]=value
  }else digits[side][id]=value
}
function setTarget(ctx,metric,goal){
  const area=ctx.tab,id=metric.id,requested=ctx.side==='both'?['left','right']:[ctx.side]
  if(ctx.loading||isRigged(ctx.s)||!metric.control)return
  if(!Number.isFinite(goal)||goal<=0){ctx.notify('Enter a positive measurement in millimetres.',true);ctx.refresh();return}
  if(requested.every(side=>Math.abs((find(report(ctx,area,side),id)?.mm??-1)-goal)<.005)){ctx.refresh();return}
  // Evaluate trial sculpts on a detached settings document. Only the final
  // bilateral answer is recorded in editor history. The comparison identity
  // and the independent pose controls stay unchanged throughout.
  const settings=ctx.snapshot(),answers=[]
  try{
    for(const side of requested){
      const solved=solveMeasurement(metric,goal,value=>{
        assign(settings,id,side,value)
        const m=ctx.fitIdentity(false,settings)
        return sampleMetric(ctx.body,m,area,side,id)?.mm
      })
      assign(settings,id,side,solved.value)
      answers.push({...solved,side})
    }
    ctx.edit(s=>{
      if(answers.length===2&&Math.abs(answers[0].value-answers[1].value)<1e-6)assign(s,id,'both',answers[0].value)
      else for(const a of answers)assign(s,id,a.side,a.value)
    })
    const missed=answers.filter(a=>a.limited)
    if(missed.length)ctx.notify('Closest fit · '+missed.map(a=>a.side+' '+fmt(a.mm,2)+' mm').join(' · '))
  }catch(e){
    ctx.draw();ctx.repaint();ctx.notify(e.message,true)
  }
}
export function measurePanel(ctx){
  const area=ctx.tab,hand=area==='Hands'
  const sample=report(ctx,area,active(ctx))
  const root=div('param-body digit-measure')
  const left=choose('Edit side',sideNames,ctx.side,v=>ctx.setDigitSide(v))
  const overlay=toggle('Show guide',ctx.showDigitOverlay!==false,v=>{ctx.showDigitOverlay=v;ctx.guides.paint()})
  const csv=button('Save CSV',()=>download(measurementCSV(ctx.body,ctx.model,{fingerWidths:hand}),slug(ctx.s.name)+'-hands-feet.csv','text/csv'),'FileSpreadsheet','link')
  const summary=div('digit-summary'),body=div('digit-numbers')
  const controls=new Map()
  const focus=button('Frame '+(hand?'hand':'foot'),()=>ctx.focus(area.toLowerCase()),'Focus','link')
  const zoom=button('Detail',()=>{
    const sample=digitSamples(ctx,true)[0]
    if(sample)ctx.view.detail(sample.points)
  },'ZoomIn','link','Frame the selected measurement')
  const header=div('pad stack',left,div('split',overlay,zoom,focus))
  const group=div('digit-block',titleRow(hand?'Hand dimensions':'Foot dimensions',span('digit-unit','mm')))
  const grid=div('digit-grid',span('',''),...names.map(x=>span('digit-head',x)))
  function mark(id){
    ctx.measureDigit??={};ctx.measureDigit[area]=id
    refresh();ctx.guides.paint()
  }
  function field(metric,label){
    const id=metric.id
    const input=metric.control?attr(h('input','digit-value'),{type:'number',step:'0.1',min:'0.01','aria-label':label+' in mm',inputmode:'decimal'}):
      button('',()=>mark(id),'','digit-value readonly',label)
    input.dataset.measure=id
    input.onfocus=()=>mark(id)
    if(metric.control){
      input.onchange=()=>{
        const current=find(report(ctx,area,active(ctx)),id)
        setTarget(ctx,current,input.valueAsNumber)
        input.value=fmt(find(report(ctx,area,active(ctx)),id).mm,2)
      }
      input.onkeydown=e=>{
        if(e.key==='Enter'){e.preventDefault();input.blur()}
        if(e.key==='Escape'){input.value=fmt(find(report(ctx,area,active(ctx)),id).mm,2);input.blur()}
      }
    }
    controls.set(id,input);return input
  }
  for(const row of sample.overall)group.append(div('digit-row',button(row.label,()=>mark(row.id),'','digit-name'),field(row,row.label)))
  for(const row of sample.rows){
    grid.append(button(row.label,()=>mark(row.id+'Length'),'','digit-name'))
    for(const k of names)grid.append(field(row.metrics[k],row.label+' '+k.toLowerCase()))
  }
  const second=div('digit-block',titleRow(hand?'Fingers':'Toes',span('digit-unit','mm')),grid)
  const ratios=new Map()
  let widths
  if(hand){
    const sections=div('digit-grid',span('',''),...['PIP','Shaft','PIP ÷ shaft'].map(x=>span('digit-head',x)))
    for(const row of sample.rows){
      const {PipWidth,MidShaftWidth}=row.metrics
      if(!PipWidth)continue
      const ratio=attr(h('output','digit-ratio'),{'aria-label':row.label+' PIP to shaft width ratio'})
      ratios.set(row.id,ratio)
      sections.append(span('digit-name',row.label),field(PipWidth,row.label+' PIP width'),
        field(MidShaftWidth,row.label+' mid-shaft width'),ratio)
    }
    widths=div('digit-block digit-widths',titleRow('Joint and shaft widths',span('digit-unit','mm')),sections,
      info('Shaft width is measured halfway from the middle joint (PIP) to the end joint (DIP).'))
  }
  const help=info('Lengths follow the neutral joint chain to the tip. '+(hand?'Tip width':'Width')+' and depth use a cross-section halfway from the last joint to the tip. The guide follows the current pose.')
  const fields=div('digit-bottom',div('split',csv,
    hand?button('Both hands',()=>ctx.focus('handPair'),'Hand','link'):button('Both feet',()=>{ctx.side='both';ctx.panel(true);ctx.focus('feet')},'Footprints','link')),help)
  function refresh(){
    if(ctx.tab!==area||ctx.sub!=='Measure')return
    const locked=isRigged(ctx.s),id=selected(ctx,area),rep=report(ctx,area,active(ctx))
    const picked=find(rep,id)
    if(!picked)return
    for(const metric of all(rep)){
      const item=controls.get(metric.id)
      item.classList.toggle('active',id===metric.id)
      if(metric.control){
        if(document.activeElement!==item)item.value=metric.mm==null?'':fmt(metric.mm,2)
        // Keep valid measurements focusable for inspection and guide selection.
        item.readOnly=locked
        item.classList.toggle('readonly',locked)
        item.disabled=metric.mm==null
      }else{
        item.textContent=fmt(metric.mm,2)
        if(metric.label&&item.closest('.digit-widths'))item.setAttribute('aria-label',item.title+', '+item.textContent+' mm')
      }
    }
    for(const row of rep.rows){
      const value=ratios.get(row.id)
      if(value)value.textContent=row.pipToShaft==null?'—':fmt(row.pipToShaft,2)+'×'
    }
    const compare=['left','right'].map(side=>find(report(ctx,area,side),id).mm)
    const which=rep.rows.find(r=>Object.values(r.metrics).includes(picked))
    const label=which?which.label+' '+(picked.label??picked.control.label.toLowerCase()):picked.label
    const limited=compare.some(x=>x==null)
    const detail=which&&id.endsWith('Length')?div('digit-chain',...which.segments.map((n,i)=>div('',span('',i===which.segments.length-1?'Distal':i===0?'Proximal':'Middle'),h('b','',fmt(n,2))))):null
    summary.replaceChildren(titleRow(label,span('digit-unit','mm')),div('digit-pair',...[...compare,limited?null:compare[0]-compare[1]].map((n,i)=>
      div('',span('',i===0?'Left':i===1?'Right':'L − R'),h('b','',fmt(n,2))))))
    if(detail)summary.append(detail)
    body.textContent=locked?'Measurements are read-only while rigged. To change shape, use an unrigged copy.':
      limited?'A complete cross-section could not be measured.':
      which&&!picked.control?(ctx.side==='both'?'The grid reads the left side. ':'')+'Adjust PIP width and shaft width in Shape.':
      ctx.side==='both'?'The grid reads the left side. A new target fits both sides independently.':'Editing only the '+ctx.side+' side.'
  }
  root.append(header,group,second)
  if(widths)root.append(widths)
  root.append(summary,body)
  if(hand){
    const result=attr(h('output','digit-nail-result'),{'aria-live':'polite'})
    const check=button('Check nail overlap',()=>{
      try{checkFingerNails(ctx.stage,result)}catch(error){ctx.error(error)}
    },'Scan','link')
    root.append(div('digit-bottom',check,
      info('Checks raised fingernails on both hands against skin and each other in this pose. Skips each nail’s own finger.'),result))
  }
  root.append(fields)
  ctx.watch(refresh)
  return root
}
