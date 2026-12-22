import {digitControls} from '../extremities/index.js'
import {normalizeProject,labelOf} from './storage.js'
import {stateFor} from './runtime.js'
import {bodyPreset} from './studio-presets.js'
import {faceCards} from '../head/catalog.js'
import {applyRecommendedFill} from './preview-styles.js'

const copy=structuredClone
const bodyFields=['preset','scale','prior','targets','fitTargets','sourceRaw','solved','layers','blend','bodyDelta','parametric','custom','detail','clean']
function attachment(dst,src,key){
  if(src.attachments?.[key])dst.attachments[key]=copy(src.attachments[key])
  else delete dst.attachments[key]
}
// Full-weight replacement at the project boundary. Keep the receiving
// presentation, expression, rig pose, name and project ID. In particular,
// never transplant a body attachment when the user has selected Head only.
export function applyParts(current,source,part){
  if(!['head','body','both'].includes(part)||current.engine!=='epic'||source.engine!=='epic')
    throw Error('Choose a MetaHuman preset to apply individual parts.')
  const state=copy(current)
  if(part!=='body'){
    const {expression,rawExpression,teeth}=state.head
    state.head={...copy(source.head),expression,rawExpression}
    if(teeth?.jawOpen!=null)(state.head.teeth??={}).jawOpen=teeth.jawOpen
    else if(state.head.teeth)delete state.head.teeth.jawOpen
    if(source.look.animeFace)state.look.animeFace=true
    else delete state.look.animeFace
    attachment(state,source,'face')
  }
  if(part!=='head'){
    for(const k of bodyFields)state[k]=copy(source[k])
    attachment(state,source,'body')
    for(const side of [null,'left','right']){
      const from=side?source.digits[side]:source.digits,to=side?state.digits[side]:state.digits
      if(side){
        if(from.relax)to.relax=copy(from.relax)
        else delete to.relax
      }
      for(const c of digitControls)if(c.kind!=='pose'){
        if(Object.hasOwn(from,c.id))to[c.id]=from[c.id]
        else delete to[c.id]
      }
    }
  }
  return state
}

export function presetChoices(ctx,id,saved){
  if(ctx.s.engine!=='epic'||saved&&saved.state.engine!=='epic')return []
  const name=saved?.state.name??labelOf(id)
  const card=saved?null:bodyPreset(id)
  const head=!!saved||!!card?.face||!!ctx.library.get(id)?.faceId
  const use=part=>ctx.task('Applying '+name+'…',async()=>{
    const next=saved?normalizeProject(saved.state,ctx.library):stateFor(id,'epic',ctx.library)
    const state=applyParts(ctx.snapshot(),next,part)
    // Saved character cards already carry an explicit fill in their look.
    // Do not infer a recommendation from the original starter of a save.
    const recipe=part==='head'?faceCards[card?.face]:card
    applyRecommendedFill(state.look,saved?saved.state.look?.renderStyle:recipe?.recommendedFill)
    const idBefore=ctx.saveId
    await ctx.replace(state,{id:idBefore,fit:false,keep:true})
    if(part!=='body'){ctx.marker=null;ctx.gauge=null;ctx.panel(true)}
    ctx.drawer(null)
    ctx.notify(name+' · '+({head:'Head',body:'Body',both:'Head and body'})[part]+' applied')
  })
  const actions=[]
  if(head)actions.push(['Apply head only','ScanFace',()=>use('head')])
  actions.push(['Apply body only','PersonStanding',()=>use('body')])
  if(head)actions.push(['Apply head and body','UserRound',()=>use('both')])
  return actions
}
