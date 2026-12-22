import {contactPatch,inspectContact} from '../posing/inspect-contact.js'
import {attr,button,h,info,row,section,select,toggle} from './ui.js'

const pairs=['hand','forearm','thigh','foot'].flatMap(part=>[
  [part+'_l','Left '+part],[part+'_r','Right '+part]
])

export function contactInspector(ctx){
  let source='foot_l',target='plane',sample,follow=false
  const result=attr(info(''),{role:'status'})
  const height=attr(h('input',''),{type:'number',step:'1',value:'0','aria-label':'Support height in mm'})
  const level=row('Height · mm',height)
  function clear(){
    level.hidden=target!=='plane'
    sample=null
    result.textContent='Check the posed skin, excluding clothes and motion.'
  }
  const first=select('Contact region',pairs,source,v=>{source=v;clear()})
  const second=select('Compare with',[['plane','Horizontal support'],['torso','Torso'],...pairs],target,v=>{target=v;clear()})
  function check(){
    const model=ctx.model
    if(source===target){result.textContent='Choose two different regions.';return}
    if(target==='plane'&&!Number.isFinite(height.valueAsNumber)){result.textContent='Enter a height.';return}
    const patch=key=>contactPatch(ctx.body,model,key)
    const reading=inspectContact(patch(source),target==='plane'?height.valueAsNumber/1000:patch(target))
    sample=model
    if(!reading){result.textContent='Region unavailable.';return}
    const mm=reading.distance*1000
    result.textContent=Math.abs(mm)<.05?(reading.sampled?'Contact or crossing · no measurable vertex depth':'Contact · 0.0 mm'):
      (mm>0?reading.sampled?'Sampled gap · ≈ ':'Gap · ':reading.sampled?'Sampled overlap · ≈ ':'Below support · ')+Math.abs(mm).toFixed(1)+' mm'
  }
  height.oninput=clear
  clear()
  const auto=toggle('Recheck after pose edits',false,value=>{follow=value;if(value)check()})
  ctx.watch(()=>{
    if(sample&&sample!==ctx.model)clear()
    if(follow&&!ctx.pending&&!sample)check()
  })
  return section(ctx,'Contact inspector',[row('Region',first),row('Against',second),level,auto,
    button('Check clearance',check,'Ruler','secondary fill'),result])
}
