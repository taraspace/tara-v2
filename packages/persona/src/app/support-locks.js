import {bindSupport,solveSupports,supportError} from '../posing/support-lock.js'
import {attr,button,div,h,info,section,select,row} from './ui.js'

const limbs=['hand','calf','foot'].flatMap(part=>['l','r'].map(side=>[
  part+'_'+side,(side==='l'?'Left ':'Right ')+(part==='calf'?'knee':part)
]))
const planes=[['-y','Below · Y'],['+y','Above · Y'],['-x','Low X'],['+x','High X'],['-z','Low Z'],['+z','High Z']]
const chain=id=>(id.startsWith('hand')?'arm':'leg')+id.slice(-1)

// Temporary working constraints. Commit only normal joint channels as
// part of the gesture's existing undo step; no changes to the project format.
export function applySupports(ctx){
  if(!ctx.supports?.size||ctx.motion.active||ctx.motion.dynamic)return
  const {state,residual}=solveSupports(ctx.body,ctx.s,[...ctx.supports.values()],
    candidate=>ctx.fitIdentity(false,candidate,{bodyStateOnly:true}))
  if(state!==ctx.s){
    ctx.s.angles=state.angles
    if(state.poseGround!=null)ctx.s.poseGround=state.poseGround
  }
  if(residual>.001)ctx.notify('Support out of reach · '+(residual*1000).toFixed(1)+' mm remaining')
}

export function supportLocks(ctx){
  const locks=ctx.supports??=new Map()
  let id='hand_l',direction='-y'
  const level=attr(h('input'),{type:'number',step:'any',placeholder:'Current','aria-label':'Plane coordinate in mm'})
  const summary=attr(info(''),{role:'status'})
  const add=button('Hold on plane',()=>{
    if(level.validity.badInput)return
    const value=level.value===''?undefined:level.valueAsNumber/1000
    const lock=bindSupport(ctx.body,ctx.model,id,direction,value)
    if(!lock)return ctx.notify('No support patch on this limb.')
    locks.set(chain(id),lock)
    ctx.edit(()=>{})
  },'Pin','secondary fill')
  const release=button('Release all',()=>{locks.clear();ctx.refresh()},'PinOff','secondary fill')
  ctx.watch(()=>{
    release.disabled=!locks.size
    summary.textContent=Array.from(locks.values(),lock=>{
      const name=limbs.find(([key])=>key===lock.id)[1]
      return name+' · '+lock.axis.toUpperCase()+' '+(1000*lock.level).toFixed(1)+' mm · error '+
        Math.abs(1000*supportError(ctx.model,lock)).toFixed(1)+' mm'
    }).join(' / ')||'Blank holds the current surface. One plane per limb. Slide along it freely.'
  })
  return section(ctx,'Support locks',[
    row('Limb',select('Supported limb',limbs,id,v=>{id=v})),
    row('Surface',select('Support side',planes,direction,v=>{direction=v})),
    row('Level · mm',level),div('stack',add,release),summary
  ])
}
