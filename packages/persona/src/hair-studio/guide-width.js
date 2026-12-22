import {guides} from './curves.js'

// Local thickness is a percentage of the material width. Keep the source
// taper, wisp classification and collision radii independent of this finish.
export const guideWidth=(groom,id)=>(groom.guideWidths?.[id]??100)*.01

export function setGuideWidth(groom,ids,percent){
  const before=groom.guideWidths
  let next=before
  for(const id of ids){
    if((before?.[id]??100)===percent)continue
    if(next===before)next=before?.slice()??Array(guides).fill(100)
    next[id]=percent
  }
  if(next===before)return
  if(next.some(v=>v!==100))groom.guideWidths=next
  else delete groom.guideWidths
}

// Hybrid detail bindings are float32. Keep the integer lock ID and use
// its eight exact fractional bits for an optional percentage. Existing
// bindings have a zero fraction and retain the original radius.
export const packLockWidth=(lock,percent=100)=>percent===100?lock:lock+percent/256
