import {protectedPoints,displaced} from '../solve/parameters.js'
import {allPresets} from '../../head/catalog.js'
import {links,proportions} from './geometry.js'
import {step,folded} from '../solve/step.js'

export function measureHead(rig,data,h){
  const p=rig.apply({positions:data.anchor},{...h,expression:{},rawExpression:{}}).head.anchor
  return {p,ratios:proportions(p,rig.mirrorVertex)}
}
// Only sample the neutral identity. Every candidate uses the real rig, with
// the manual gesture already applied. Keep saved expression and detail edits.
export function solveBalance({rig,data,head,target,enabled,strength,before,driver}){
  const start=measureHead(rig,data,head)
  const original=before?measureHead(rig,data,before).ratios:null
  const skip=message=>({values:{},message})
  if(!start.ratios||before&&!original)return skip('No usable front landmarks.')
  if(!strength)return skip('Increase strength to adjust the face.')
  const pins=protectedPoints(rig,head)
  const locked=new Set(links.filter(x=>!enabled.has(x.key)).map(x=>x.key))
  const rows=links.filter(({key})=>!locked.has(key)&&(!original||Math.abs(start.ratios[key]-original[key])>.00025))
  if(!rows.length)return skip(original?'':'Select a relationship first.')
  const keys=new Set()
  for(const {key,vertical} of rows){
    // When directly editing a linked measurement, compensate through its
    // denominator only if the artist allowed the outline to move.
    if(key!==driver)keys.add(key)
    else if(enabled.has('outline'))keys.add(vertical?'chinLength':'faceWidth')
  }
  if(!keys.size)return skip('Kept your edit. The outline is locked.')
  const defaults=allPresets[head.preset]?.values
  const params=Array.from(keys,key=>{
    const v=head.values?.[key]??defaults?.[key]??0
    return {key,v,lo:-100-v,hi:100-v}
  }).filter(x=>x.lo<=0&&x.hi>=0)
  const values=x=>Object.fromEntries(params.flatMap(({key,v},i)=>x[i]?[[key,v+x[i]]]:[]))
  const measure=x=>measureHead(rig,data,{...head,values:{...head.values,...values(x)}})
  const goals=rows.map(({key})=>start.ratios[key]+(target[key]-start.ratios[key])*strength/100)
  const diff=m=>rows.map(({key},i)=>(goals[i]-m.ratios[key])*1000)
  const loss=m=>diff(m).reduce((sum,x)=>sum+x*x,0)
  let x=new Float64Array(params.length),state=start,blocked=false
  // The six response curves are nearly linear over a gesture. Reuse the
  // measured Jacobian, but re-evaluate the coupled rig and limits each step.
  const cols=params.map(({hi},i)=>{
    const probe=x.slice(),d=hi>=3?3:-3
    probe[i]=d
    const q=measure(probe).ratios
    return rows.map(({key})=>q?(q[key]-start.ratios[key])*1000/d:0)
  })
  for(let k=0;k<10&&loss(state)>.1;k++){
    const delta=step(cols,diff(state),x,params,.002)
    let accepted=false
    for(const scale of [1,.5,.25]){
      const y=x.map((v,i)=>Math.round(v+delta[i]*scale))
      if(y.every((v,i)=>v===x[i]))break
      const next=measure(y)
      if(!next.ratios||loss(next)>=loss(state))continue
      if(pins.some(id=>displaced(start.p,next.p,id))||folded(data.triangles,start.p,next.p)){
        blocked=true
        continue
      }
      x=y;state=next;accepted=true;break
    }
    if(!accepted)break
  }
  const result=values(x)
  const changed=Object.keys(result).map(key=>{
    const name=links.find(x=>x.key===key)?.name??rig.controls.find(c=>c.id===key).label
    return name+' '+(result[key]>0?'+':'')+result[key]
  })
  const limit=blocked?'Restricted by pins or mesh safety.':loss(state)>4?'Reached an adjustment limit.':''
  return {values:result,ratios:state.ratios,message:[changed.join(' · '),limit].filter(Boolean).join(' ')||'Already within range.'}
}
