// Ctrl + Shift. Prepare the
// source bodies off the active layer stack. A release that races a load
// is remembered and results in just one undoable operation when ready.
import {commitBlend,setFaceBlend} from '../head/operations.js'
import {isRigged} from '../rig/schema.js'
import {labelOf} from './storage.js'
import {button} from './ui.js'
const clone=structuredClone
export const canPair=(ctx,keys)=>ctx.s.engine==='epic'&&!ctx.fixed&&!isRigged(ctx.s)&&keys?.length>0&&
  keys.length<=3&&keys.every(id=>ctx.library.get(id)?.kind==='preset'&&ctx.body.head?.nativePresets[id])
// A region can blend back toward the original design after body edits.
export const defaultKeys=ctx=>(ctx.blendChoices?.()??ctx.presetChoices()).map(([key])=>key).slice(0,3)

function prepare(state,keys,origin,pair,region,symmetry){
  const layers=clone(state.layers),last=layers.at(-1)
  if(origin==='body'){
    if(last?.sealed||last?.region!=='Whole')throw Error('Choose Whole to blend head and body together.')
    last.pair=pair;last.sealed=true
    return layers
  }
  if(last&&!last.sealed){
    if(last.sources.some(x=>x.weight>0))last.sealed=true
    else layers.pop()
  }
  const op={type:last?.type||'Both',region:region||'Whole',symmetry:symmetry??last?.symmetry??state.head.symmetry!==false,
    sources:keys.map(key=>({key,weight:0})),sealed:!!pair,pins:{...state.targets}}
  if(pair)op.pair=pair
  if(state.solved)op.anchor=Array.from(state.solved)
  layers.push(op)
  return layers
}
export function applyPair(state,before,layers,weights,origin,done){
  state.layers=layers.slice()
  const op=state.layers[state.layers.length-1]=clone(layers.at(-1))
  for(let i=0;i<op.sources.length;i++)op.sources[i].weight=weights[i]||0
  state.targets={};state.solved=null
  if(!op.pair)return
  const sources=op.sources.map(({key,weight})=>({preset:key,weight}))
  state.head=clone(before.head)
  if(origin!=='face')setFaceBlend(state.head,before.head,'global',sources,{restart:true})
  if(done){
    commitBlend(state.head,state.head)
    const step=state.head.appliedBlends.at(-1)
    step.pair=op.pair
  }
}

export function regionDrag(ctx,region){
  const last=ctx.s.layers.at(-1)
  return begin(ctx,last?.sources.map(x=>x.key),'region',region)
}
export function pairedDrag(ctx,keys,origin='viewport'){
  return begin(ctx,keys,origin)
}
function begin(ctx,keys,origin,region){
  const dual=origin!=='region'
  if(!keys?.length)keys=defaultKeys(ctx)
  if(!keys.length)return null
  if((dual&&!canPair(ctx,keys))||ctx.fixed||isRigged(ctx.s)){
    ctx.notify(ctx.fixed?'Convert the fixed body before blending.':'Blend the head and body separately.')
    return null
  }
  const before=ctx.snapshot(),old=ctx.layers,pair=dual?crypto.randomUUID():null
  const last=before.layers.at(-1)
  const symmetry=dual?undefined:(last&&!last.sealed?last.symmetry:ctx.newSymmetry??last?.symmetry??true)
  const layers=prepare(before,keys,origin,pair,region,symmetry)
  // Generated designs and already blended layers have stable rest buffers.
  // File imports can re-use the live poser during conversion, so seed those
  // from the first evaluated blend instead.
  const preview=!dual&&!ctx.file&&!before.prior?{initial:ctx.model}:{}
  let ticket=null
  let latest=[],released=false,busy=false,ready,finished=false,changed=false
  const update=()=>{
    if(!ready||finished)return
    const active=latest.some(v=>v>0)
    if(!active&&!changed){
      if(released){finished=true;ctx.draw();ctx.repaint()}
      return
    }
    // End the gesture even at zero so a caller can drag out and back with
    // the exact pre-drag targets, sculpt and skeleton still in effect.
    // With fewer than three donors an entire arc can have zero weight.
    // Keep sampling the zero endpoint until release instead of repeatedly
    // restoring (and fitting) the pinned project throughout that arc.
    const sampling=!dual&&!released&&!!preview.render
    ctx.edit(s=>{
      if(active||sampling){
        applyPair(s,before,layers,latest,origin,released)
        ctx.layers=ready
      }else{
        for(const key of ['targets','solved','layers','head'])s[key]=clone(before[key])
        ctx.layers=old
      }
    },released?'end':'drag',{range:true,panel:released,blendPreview:!dual&&!released?preview:undefined})
    changed=true
    if(released){
      finished=true
      if(active&&dual)ctx.notify('Head and body blended · Undo restores both')
    }
  }
  function schedule(){
    if(finished||!ready)return
    if(released||dual){
      if(ticket!==null)cancelAnimationFrame(ticket)
      update()
    }else if(ticket===null){
      ticket=requestAnimationFrame(()=>{ticket=null;update()})
    }
  }
  async function load(){
    busy=true
    ready=await ctx.task(dual?'Preparing head and body…':'Preparing body sources…',async()=>{
      const [plan]=await Promise.all([ctx.planBlend({...before,layers}),ctx.body.head.enableCreator()])
      return plan
    })
    schedule()
  }
  return {keys,labels:keys.map(labelOf),read:()=>latest,cancel(){
    if(finished)return
    finished=true
    if(ticket!==null)cancelAnimationFrame(ticket)
    if(changed&&ctx.pending){
      ctx.layers=old
      ctx.edit(s=>{
        for(const key of ['targets','solved','layers','head'])s[key]=clone(before[key])
      },'end',{range:true,panel:true})
    }
  },apply(values,phase){
    latest=keys.map((_,i)=>Math.min(1,Math.max(0,values[i]||0)))
    released=phase!=='drag'
    if(!busy)void load()
    else schedule()
  }}
}
export function pairedButton(ctx,keys,origin,read){
  if(!canPair(ctx,keys))return null
  const control=button('Blend head and body',()=>pairedDrag(ctx,keys,origin)?.apply(read(),'end'),'Blend','secondary fill')
  ctx.watch(()=>control.disabled=!read().some(x=>x>0))
  return control
}
