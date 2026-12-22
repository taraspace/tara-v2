import {customDefaults,refinementDefaults,scheduleKeys,faceDefaults,faceScheduleKeys} from '../conform/custom/index.js'
import {h,div,span,select,attr,button,toggle,info,fmt} from './ui.js'

export function numeric(label,initial,change,{min=0,max=1000,step='any',integer=false}={}){
  const input=attr(h('input','scan-num'),{type:'number','aria-label':label,step,min,max})
  input.value=initial
  input.onchange=()=>{
    const value=input.valueAsNumber
    if(!Number.isFinite(value)||value<min||value>max||(integer&&!Number.isInteger(value))){
      input.value=initial;return
    }
    change(value);initial=value
  }
  input.onkeydown=e=>{
    if(e.key==='Enter')input.blur()
    if(e.key==='Escape'){e.preventDefault();input.value=initial;input.blur()}
  }
  return input
}
export const line=(name,el)=>div('scan-row',span('',name),el)
export function range(label,value,change,{min=0,max=1,step=.01,unit='%'}={}){
  const input=attr(h('input','track'),{type:'range','aria-label':label,min,max,step})
  input.value=value
  const text=v=>unit==='%'?Math.round(v*100)+unit:fmt(v,1)+unit
  const reading=span('scan-reading',text(value))
  input.oninput=()=>{reading.textContent=text(+input.value);change(+input.value)}
  return div('scan-range',span('',label),input,reading)
}
function color(label,value,change){
  const input=attr(h('input'),{type:'color','aria-label':label})
  input.value=value
  input.oninput=()=>change(input.value)
  return h('label','scan-tint',input,span('',label))
}
const schedules={icp:'Surface',icpTol:'Match threshold',normalCompat:'Normal match',keypoint:'Landmarks',regGlobal:'Global shape',regLocal:'Local shape',regProportions:'Proportions',regPose:'Pose',modelRegularization:'Face model',patchSmoothness:'Patch smoothness'}
const curves=[['0','Fixed'],['1','Linear'],['2','Quadratic'],['3','Log']]
const refineLabels={iterations:'Iterations',vertexWeight:'Surface weight',keypoint:'Landmark weight',laplacian:'Laplacian smoothing',strain:'Strain',bending:'Bending',vertexReg:'Vertex regularization',icpTol:'Match threshold'}
const int={integer:true,max:100,step:1}
const iteration=(label,model,key,changed,opts)=>line(label,numeric(label,model[key],v=>{model[key]=v;changed()},opts))
export const fold=(name,...children)=>h('details','scan-fold',h('summary','',name),div('scan-stack',children))
function weights(settings,keys,changed,prefix=''){
  const table=div('scan-table',span('','Weight'),span('','Start'),span('','End'),span('','Curve'))
  for(const key of keys){
    const max=key==='normalCompat'?1:10000,name=prefix+schedules[key]
    const num=(suffix,label)=>numeric(name+' '+label,settings[key+suffix],v=>{settings[key+suffix]=v;changed()},{max})
    const end=num('End','end')
    const curve=select(name+' curve',curves,settings[key+'Curve'],value=>{
      settings[key+'Curve']=+value;end.disabled=!+value;changed()
    },'slim')
    end.disabled=!settings[key+'Curve']
    table.append(span('',schedules[key]),num('','start'),end,curve)
  }
  return table
}
export function faceFields(store,changed,redraw){
  const f=store.faceSettings
  return fold('Face solver',
    iteration('Face iterations',f,'iterations',changed,int),
    iteration('Damping',f,'lmDamping',changed,{max:100}),
    weights(f,faceScheduleKeys,changed,'Face '),
    button('Reset face settings',()=>{store.faceSettings={...faceDefaults};changed();redraw()},'RotateCcw','link'))
}
export function manualFields(store,changed,redraw){
  const settings=store.settings
  const table=weights(settings,scheduleKeys,changed)
  const field=(label,key,opts)=>iteration(label,settings,key,changed,opts)
  return div('scan-stack',field('Body iterations','iterations',int),field('Pose chain','poseChain',{max:100}),
    toggle('Symmetric solution',settings.symmetry,on=>{settings.symmetry=on;changed()}),
    table,
    fold('Neck seam',toggle('Smooth neck seam',settings.applyNeckSeamSmoothing,v=>{settings.applyNeckSeamSmoothing=v;changed()}),
      field('Seam iterations','seamIterations',int),field('Smoothing strength','seamLaplacian',{max:2}),field('Seam rings','seamRings',int)),
    button('Reset manual settings',()=>{store.settings={...customDefaults};changed();redraw()},'RotateCcw','link'))
}
export function refinementFields(store,changed,redraw){
  return fold(store.auto?'Refine vertices settings':'Vertex refinement',
    store.auto&&info('These settings control Refine vertices only. Run fit uses the automatic schedule.'),
    Object.keys(refineLabels).map(k=>iteration(refineLabels[k],store.refinement,k,changed,k==='iterations'?int:{})),
    info('Refine keeps the current shape and pose controls. It recomputes surface offsets from the scan.'),
    button('Reset refinement',()=>{store.refinement={...refinementDefaults};changed();redraw()},'RotateCcw','link'))
}
export function viewFields(store,invalidate){
  const setter=key=>v=>{store[key]=v;invalidate()}
  return fold('Viewport display',
    line('Draw order',select('Draw order',[['depth','Surface depth'],['scan','Scan on top'],['guide','Model on top']],store.style,setter('style'),'slim')),
    div('scan-colors',color('Scan',store.scanColor,setter('scanColor')),color('Model',store.guideColor,setter('guideColor'))),
    range('Scan opacity',store.opacity,setter('opacity')),range('Model opacity',store.guideOpacity,setter('guideOpacity')),
    toggle('Show topology',store.wire,setter('wire')))
}
export function pointFields(store,invalidate){
  const setter=key=>v=>{store[key]=v;invalidate()}
  return div('scan-stack',
    toggle('Show all preset points',store.showAll,setter('showAll')),
    toggle('Show connecting lines',store.lines,setter('lines')),
    range('Marker size',store.pointSize,setter('pointSize'),{min:.1,max:5,step:.1,unit:'×'}),
    div('scan-colors',color('Scan points',store.pinColor,setter('pinColor')),color('Model points',store.markerColor,setter('markerColor'))))
}
