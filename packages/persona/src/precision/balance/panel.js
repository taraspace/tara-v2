import {attr,button,div,h,icon,pressed,select,span,tool} from '../../app/ui.js'
import {links,rf,library} from './geometry.js'
import {measureHead,solveBalance} from './solver.js'
import {fitRF,fitSteps,rfFrame,extra,groups} from './rf.js'
import {browSamples} from './brows.js'
import {drawGuide} from './overlay.js'
import './panel.css'

const key='forma.balance.reference.1'
function saved(){
  try{
    const v=JSON.parse(localStorage.getItem(key))
    if(links.every(({key:k})=>Number.isFinite(v?.[k])&&v[k]>.05&&v[k]<1.3))return v
  }catch{}
}
const percent=x=>(100*x).toFixed(1)
const row=(...items)=>div('bal-line',...items)
export function faceBalance({rig,data,current,look=()=>({}),paint,apply,preview,front}){
  const root=div('face-balance')
  const enabled=new Set([...links.map(x=>x.key),...extra.filter(k=>k!=='brows'&&k!=='thickness')])
  const refs={mask:rf,library,saved:saved()}
  let mode='Off',source='mask',opacity=78,strength=100,visible=true,holding=null
  let job,frame,baseline,actual,frozen,fit,live=false,proposal,preset,showErrors=false
  const alignment={scale:100,offset:0,lift:0}
  let lastKey,ratios,previewRatios,stencil=true,solution,viewOK=true
  const trigger=button('Face balance',()=>setMode(mode==='Off'?'Guides':'Off'),'VenetianMask','balance-trigger')
  const body=div('bal-body')
  const note=attr(div('bal-note'),{role:'status'})
  const warning=div('bal-warning','Return to Front to see the mask.')
  const instructions=div('bal-info')
  const help=h('details','bal-help',h('summary','','How to read the guides'),
    h('p','','Blue dots follow the visible face. Gold ticks mark the reference. The RF drawing uses one fixed scale. Align it before fitting. Gap lines connect landmarks to targets. The fit uses a neutral head and preserves your point edits. Brow shape fits the hair band. Brow thickness adjusts the distance between its upper and lower edges. Color and density stay unchanged.'),
    h('p','','Measurements use the neutral head. Widths use cheek span. Heights run from the eye line to the chin. Eye centers use the inner and outer corners. A smile or perspective can shift the visible dots.'),
    h('p','','The studio mean uses eight local faces. Neither template predicts attractiveness. Edit the target numbers to make your own. Save stores one set in this browser.'))
  const triggerState=span('bal-state')
  trigger.append(triggerState)
  root.append(trigger,body)
  const modes=['Off','Guides','Auto'].map(name=>button(name,()=>setMode(name)))
  const show=tool('Eye','Show or hide guides',()=>{visible=!visible;refresh();paint()})
  const mask=button('RF mask',()=>{stencil=!stencil;refresh();paint()},'VenetianMask')
  const reference=select('Balance reference',[],'',v=>{
    if(v==='snapshot')refs.snapshot={...read()}
    source=v;stencil=v==='mask';reset()
  })
  const selector=reference.querySelector('select')
  function options(){
    selector.replaceChildren(...Object.entries({mask:'RF mask',library:'Studio mean',snapshot:'Capture current face',saved:'Saved proportions',custom:'Custom proportions'})
      .filter(([id])=>id==='snapshot'||refs[id]).map(([id,label])=>new Option(id==='snapshot'&&source==='snapshot'?'Captured face':label,id)))
    selector.value=source
  }
  function read(){
    const head=current(),style=look(),id=JSON.stringify([head,style.frame,style.browLength,style.browSoftness,style.browDensity])
    if(lastKey!==id){
      const m=measureHead(rig,data,head)
      ratios=m.ratios;actual=m.p
      if(!frame||preset!==head.preset){
        baseline=m.p;frozen=null;preset=head.preset
        frame=rfFrame(baseline,rig.mirrorVertex,alignment)
      }
      fit=null;job=null
      if(live){live=false;previewRatios=null;proposal=null;preview(null)}
      lastKey=id;solution=null;note.textContent=''
    }
    return ratios
  }
  function reset(message='',keepTrial=false){
    if(!keepTrial)trial=0
    end();fit=null
    solution=null
    options();refresh();paint()
    note.textContent=message
  }
  function setMode(v){
    end();mode=v;visible=true
    if(mode!=='Off')read()
    reset()
    if(mode!=='Off'&&!viewOK)front()
  }
  function range(label,value,onchange){
    const input=attr(h('input'),{type:'range',min:0,max:100,step:1,'aria-label':'Balance '+label})
    const out=h('output')
    input.value=value;out.textContent=value+'%'
    input.oninput=()=>{out.textContent=input.value+'%';onchange(+input.value)}
    return h('label','bal-slider',label,input,out)
  }
  const lock=button('Lock outline',()=>{
    if(enabled.has('outline'))enabled.delete('outline')
    else enabled.add('outline')
    reset()
  },'LockKeyhole','','When unlocked, editing a linked feature can change face width or chin length.')
  const table=div('bal-table'),measurement=span('','Current')
  table.append(span('','Adjust'),span('','Relationship'),measurement,span('','Target %'))
  const fields=links.map(({key,name})=>{
    const input=attr(h('input'),{type:'checkbox','aria-label':'Adjust '+name})
    input.checked=enabled.has(key)
    input.onchange=()=>{if(input.checked)enabled.add(key);else enabled.delete(key);reset()}
    const label=h('label','',name)
    label.onclick=()=>input.click()
    const value=h('output')
    const target=attr(h('input'),{type:'number',min:6,max:125,step:.1,'aria-label':name+' target percent'})
    target.onchange=()=>{
      const n=target.valueAsNumber
      if(n>=6&&n<=125){
        refs.custom={...refs[source],[key]:n/100}
        source='custom';stencil=false
      }
      target.value=percent(refs[source][key])
      reset()
    }
    target.onkeydown=e=>{if(e.key==='Enter')target.blur()}
    table.append(input,label,value,target)
    return {key,value,target,input}
  })
  const capture=tool('Focus','Capture current proportions',()=>{
    refs.snapshot={...read()};source='snapshot';stencil=false;reset('Captured this neutral face.')
  })
  const store=tool('Save','Save target proportions in this browser',()=>{
    try{
      localStorage.setItem(key,JSON.stringify(refs[source]))
      refs.saved={...refs[source]};reset('Target saved in this browser.')
    }catch{note.textContent='Browser storage unavailable.'}
  })
  function solve(before,driver){
    return solveBalance({rig,data,head:current(),target:refs[source],enabled,strength,before,driver})
  }
  function suggestion(){
    read()
    if(source==='mask'){
      fit??=fitRF({rig,data,head:current(),enabled,frame,look:look()})
      const q=fit?.at(strength)
      if(!q){
        note.textContent=fit?'Preview blocked by pin or triangle checks. Try less strength.':'Select a feature first.'
        return null
      }
      const limits=fit.changes.filter(c=>c.limit).length
      note.textContent=fit.changes.length+' sliders · '+(fit.history.length-1)+' passes'+
        (limits?' · '+limits+' at limit':'')+(fit.blocked?' · Safety limited':'')
      changeList.replaceChildren(...fit.changes.map(c=>div('bal-change',span('',c.label),span('',(c.delta>0?'+':'')+Number((c.delta*strength/100).toFixed(2))))))
      return q
    }
    solution??=solve()
    note.textContent=solution.message
    return Object.keys(solution.values).length?{head:merge(solution.values),ratios:solution.ratios}:null
  }
  function merge(values){
    const head=current()
    return {...head,values:{...head.values,...values}}
  }
  function end(){
    if(job){job=null;note.textContent='';refresh()}
    if(!holding&&!live)return
    window.removeEventListener('blur',end)
    if(holding)pressed(holding,false)
    holding=null;live=false;proposal=null
    previewRatios=null
    refresh()
    preview(null)
  }
  function display(q){
    proposal=q
    previewRatios=q.ratios
    refresh()
    preview(q.head)
  }
  function previewButton(label,propose){
    const b=button(label,null,'Eye','bal-hold')
    function begin(){
      if(holding)return
      if(live)return
      const q=propose()
      if(!q)return
      holding=b;pressed(b,true)
      window.addEventListener('blur',end,{once:true})
      if(b===hold)display(q)
      else preview(merge(q))
    }
    const release=()=>{if(holding===b)end()}
    b.onpointerdown=e=>{if(e.button===0){b.setPointerCapture(e.pointerId);begin()}}
    b.onlostpointercapture=b.onpointercancel=b.onblur=release
    b.onkeydown=e=>{if([' ','Enter'].includes(e.key)){e.preventDefault();begin()}}
    b.onkeyup=release
    return b
  }
  const hold=previewButton('Hold preview',suggestion)
  // A local coordinate search. Each choice updates the target, never the
  // character. Repeated passes halve the interval to refine a preference.
  let trial=0,sign=1
  const trialTitle=div('bal-info')
  function round(){
    const rows=links.filter(x=>enabled.has(x.key))
    if(!rows.length)return
    const item=rows[trial%rows.length]
    const pass=Math.floor(trial/rows.length)
    return {...item,pass,amount:Math.max(.003,(item.vertical ? .015 : .021)*.5**pass)}
  }
  function variation(side){
    const item=round()
    if(!item)return
    const {key,amount}=item
    const goal={...refs[source]}
    goal[key]=Math.max(.06,Math.min(1.25,goal[key]+side*sign*amount))
    return goal
  }
  function prefer(side){
    if(side){
      refs.custom=variation(side)
      source='custom';stencil=false
    }
    sign=Math.random()<.5?-1:1
    trial++
    reset(side?'Target updated. Apply when ready.':'',true)
  }
  const trials=div('bal-actions')
  const choices=div('bal-actions')
  for(const [name,side] of [['A',-1],['B',1]]){
    trials.append(previewButton('Hold '+name,()=>{
      const result=solveBalance({rig,data,head:current(),target:variation(side),enabled,strength})
      note.textContent=Object.keys(result.values).length?'':result.message
      return result.values
    }))
    choices.append(button('Pick '+name,()=>prefer(side)))
  }
  choices.append(button('Skip',()=>prefer(0)))
  const tune=h('details','bal-help bal-tune',h('summary','','Compare variations'),
    div('bal-stack',div('bal-info','Hold each option to compare changes to the target. Pick a favorite or skip. Each pass makes smaller changes.'),
      trialTitle,trials,choices))
  const accept=button('Apply balance',()=>{
    const q=proposal??suggestion(),message=note.textContent
    end()
    if(q&&strength){
      apply(q.head);refresh();note.textContent=message
    }
  },'Check','primary')
  const optimize=button('Fit RF',()=>{
    if(live||job){end();return}
    read()
    const finish=()=>{
      const q=suggestion()
      if(q){live=true;display(q)}
    }
    if(fit){finish();return}
    const task=job=fitSteps({rig,data,head:structuredClone(current()),enabled:new Set(enabled),frame,look:look()})
    refresh()
    note.textContent='Measuring controls…'
    function run(){
      if(task!==job)return
      try{
        const start=performance.now()
        do{
          const {value,done}=task.next()
          if(done){
            job=null;fit=value;refresh()
            if(value)finish()
            else note.textContent='No available sliders for these features.'
            return
          }
          note.textContent='Fitting RF · Pass '+(value+1)
        }while(performance.now()-start<24)
        requestAnimationFrame(run)
      }catch(e){
        job=null;refresh();note.textContent=e.message
      }
    }
    requestAnimationFrame(run)
  },'ScanFace','primary')
  const actions=div('bal-actions',optimize,hold,accept)
  const changeList=div('bal-changes')
  const changes=h('details','bal-help',h('summary','','Slider changes'),changeList)
  const features=div('bal-features')
  const checks=new Map(fields.map(({key,input})=>[key,input]))
  for(const key of extra){
    const input=attr(h('input'),{type:'checkbox','aria-label':'Adjust '+groups[key][0]})
    input.checked=enabled.has(key)
    input.onchange=()=>{if(input.checked)enabled.add(key);else enabled.delete(key);reset()}
    checks.set(key,input)
    features.append(h('label','',input,groups[key][0]))
  }
  const chooseFeatures=keys=>{
    for(const [key,input] of checks){
      input.checked=keys.includes(key)
      if(input.checked)enabled.add(key)
      else enabled.delete(key)
    }
    reset()
  }
  const scope=div('bal-actions',
    button('All features',()=>chooseFeatures(Object.keys(groups))),
    button('Brows only',()=>chooseFeatures(['brows','thickness'])),
    button('Clear',()=>chooseFeatures([])))
  const errors=button('Show gaps',()=>{showErrors=!showErrors;pressed(errors,showErrors);paint()})
  const align=h('details','bal-help',h('summary','','Mask alignment'),div('bal-stack'))
  for(const [key,label,min,max,step,unit] of [['scale','Scale',90,110,.5,'%'],['offset','Right',-8,8,.25,' mm'],['lift','Up',-8,8,.25,' mm']]){
    const input=attr(h('input'),{type:'range',min,max,step,'aria-label':'Mask '+label})
    const out=h('output')
    const sync=()=>{input.value=alignment[key];out.textContent=alignment[key]+unit}
    sync()
    input.oninput=()=>{
      alignment[key]=+input.value;sync()
      frame=rfFrame(baseline,rig.mirrorVertex,alignment)
      reset()
    }
    align.lastChild.append(h('label','bal-slider',label,input,out))
  }
  const recenter=button('Recenter',()=>{
    end()
    Object.assign(alignment,{scale:100,offset:0,lift:0})
    for(const input of align.querySelectorAll('input')){
      input.value=input.min==='90'?100:0
      input.nextSibling.textContent=input.min==='90'?'100%':'0 mm'
    }
    frame=null;lastKey=null;reset()
  })
  align.lastChild.append(row(recenter,errors))
  const strengthRow=range('Strength',strength,v=>{
    strength=v;solution=null;note.textContent=''
    if(live){
      const q=suggestion()
      if(q)display(q)
      else end()
    }
    refresh()
  })
  body.append(row(div('bal-mode',modes),tool('ScanFace','Front view',front),show),
    row(reference,capture,store),row(mask,lock),
    range('Opacity',opacity,v=>{opacity=v;paint()}),align,strengthRow,
    warning,actions,instructions,note,changes,scope,features,table,tune,help)
  function refresh(){
    triggerState.textContent=mode
    pressed(trigger,mode!=='Off');trigger.setAttribute('aria-expanded',String(mode!=='Off'))
    body.hidden=mode==='Off'
    if(body.hidden)return
    const authored=read(),r=previewRatios??authored
    const rfMode=source==='mask'
    optimize.hidden=scope.hidden=features.hidden=align.hidden=!rfMode
    lock.hidden=mode!=='Auto'
    if(optimize.lastChild.textContent!==(live||job?'Cancel':'Fit RF'))optimize.lastChild.textContent=live||job?'Cancel':'Fit RF'
    hold.disabled=live
    changes.hidden=!rfMode||!fit||!fit.changes.length
    strengthRow.firstChild.textContent=live?'Blend':'Strength'
    strengthRow.querySelector('input').setAttribute('aria-label',live?'Balance Blend':'Balance Strength')
    measurement.textContent=previewRatios?'Preview':'Current'
    modes.forEach(b=>pressed(b,b.textContent===mode))
    pressed(show,visible);pressed(mask,stencil)
    const locked=!enabled.has('outline')
    pressed(lock,locked)
    lock.replaceChildren(icon(locked?'LockKeyhole':'LockKeyholeOpen',14),locked?'Outline locked':'Outline free')
    warning.hidden=viewOK||!visible
    for(const {key,value,target} of fields){
      value.textContent=r?percent(r[key])+'%':'—'
      if(document.activeElement!==target)target.value=percent(refs[source][key])
    }
    instructions.textContent=mode==='Auto'?'Auto links the six proportions when you release a slider. Use Fit RF for the full mask.':'Guides only. Preview the checked adjustments before applying them.'
    if(rfMode&&proposal){
      instructions.textContent='RMS gap '+fit.initial.toFixed(2)+' → '+proposal.rms.toFixed(2)+' mm · Largest gap '+proposal.worst.toLowerCase()+' '+proposal.gap.toFixed(2)+' mm'
      if(proposal.browRms!=null)instructions.textContent+=' · Brows '+fit.browInitial.toFixed(2)+' → '+proposal.browRms.toFixed(2)+' mm'
    }else if(previewRatios){
      const gap=({key})=>Math.abs(r[key]-refs[source][key])*100
      const worst=links.filter(x=>enabled.has(x.key)).sort((a,b)=>gap(b)-gap(a))[0]
      if(worst)instructions.textContent=gap(worst)<.01?'All checked measurements are within 0.01 percentage points of target.':
        'Largest gap from target is '+gap(worst).toFixed(2)+' percentage points for '+worst.name.toLowerCase()+'.'
    }
    const item=round()
    trialTitle.textContent=item?item.name+' · Pass '+(item.pass+1):'Check a relationship to compare.'
    const canFit=!!r&&(!!item||rfMode&&extra.some(k=>enabled.has(k)))
    hold.disabled=!!job||live||!canFit||!strength
    optimize.disabled=!live&&!canFit
    accept.disabled=!!job||!canFit||!strength||!!(live&&!fit?.changes.length)
    tune.hidden=live||!!job
    if(rfMode&&!previewRatios&&mode!=='Auto')instructions.textContent='Fit RF previews the checked features. Blend, then apply or cancel.'
    for(const b of [...trials.children,...choices.children])b.disabled=!r||!item||!strength
  }
  function overlay(point,positions){
    if(mode==='Off'||!visible||(holding&&holding!==hold))return ''
    if(positions&&!frozen)frozen=positions.slice(0,baseline.length)
    const brows=showErrors&&source==='mask'&&(enabled.has('brows')||enabled.has('thickness'))?
      proposal?.brows??browSamples(data,look(),current(),actual,frame):[]
    const svg=drawGuide(point,rig.mirrorVertex,{projectBase:id=>point(id,frozen??undefined),target:refs[source],enabled,opacity,mask:stencil,
      frame:source==='mask'?frame:null,baseline,showErrors,brows})
    viewOK=!!svg;warning.hidden=viewOK
    return svg
  }
  function follow(before,driver){
    if(mode!=='Auto'||!before)return false
    const result=solve(before,driver)
    if(Object.keys(result.values).length)Object.assign(current().values??={},result.values)
    refresh();note.textContent=result.message
    return !!Object.keys(result.values).length
  }
  options();refresh()
  return {root,refresh,overlay,follow,cancel:end,open:()=>setMode('Guides'),get active(){return mode!=='Off'},get auto(){return mode==='Auto'}}
}
