import {createView} from './features.js'
import {browFrame,traceBrow} from './brow-trace.js'
import {browTarget} from './brow-image.js'
import {searchBrows} from './brow-search.js'
import {createPortraitSampler,evaluatePortrait} from './portrait-sampler.js'

export async function fitBrows(ctx,state,data,progress=async()=>{}){
  const skip=reason=>({state,info:{changed:0,reason}})
  const item=state.attachments?.faceReferenceFront
  if(!item?.height||!data?.photo||!data.points?.[336]||data.crop)return skip('Use a clear front face reference.')
  if(state.look.browDensity===0)return skip('Eyebrow hair is hidden.')
  if(Math.abs(item.camera?.yaw||0)>28)return skip('Use a front view for eyebrow fitting.')
  await progress('Checking visible brow edges…')
  const frame=browFrame(data)
  const {span}=frame
  const traces=[0,1].map(i=>traceBrow(data.photo,frame,i))
  if(!traces.some(t=>t.length>=6))return skip('Too little visible brow between hair and eyelids.')
  const view=createView(ctx,{angle:'Front',key:'faceReferenceFront',item:()=>item},data,true,'face')
  if(!view)return skip('Align the face before fitting eyebrows.')
  const model=evaluatePortrait(ctx,state),{rows}=view.landmarks(model)
  const angle=(item.rotation||0)*Math.PI/180,c=Math.cos(angle),s=Math.sin(angle)
  function reference(p){
    const x=(p.x-item.x)/item.height,y=(p.y-item.y)/item.height
    return frame.pixel({x:x*c-y*s,y:y*c+x*s})
  }
  const gaps=rows.map(r=>{
    const [x,y]=reference(r.model),[u,v]=frame.pixel(r.photo)
    return Math.hypot(x-u,y-v)
  }).sort((a,b)=>a-b)
  if(!gaps.length||!Number.isFinite(gaps[gaps.length>>1])||gaps[gaps.length>>1]>.074*span)return skip('Align the front face before fitting eyebrows.')
  const target=browTarget(data.photo,frame,traces)
  if(!target)return skip('No reliable visible brow pixels. Check alignment and fringe.')
  await progress('Isolating the visible brow hairs…')
  const sampler=await createPortraitSampler(ctx,state,data)
  try{return await searchBrows(state,sampler,target,progress)}
  finally{sampler.dispose()}
}
