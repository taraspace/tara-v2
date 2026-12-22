// NixieFX ParticleEditorWidgets: relative drag across the field, click to
// type. Retain the native range for keyboard support and the model bindings.
import {div,tool} from '../ui.js'

export function stepper(track,value,units,label,nudge,unitsPerPixel){
  const left=tool('ChevronLeft','Decrease '+label,()=>nudge(-1),'pg-stepper-arrow')
  const right=tool('ChevronRight','Increase '+label,()=>nudge(1),'pg-stepper-arrow')
  const field=div('pg-stepper-track',track,value,units)
  const box=div('readout pg-stepper',left,field,right)
  field.title='Drag to adjust · Shift for fine control · Click to type'
  track.addEventListener('pointerdown',e=>{
    if(e.button!==0||!e.isPrimary)return
    e.preventDefault()
    document.activeElement?.blur()
    const perPixel=unitsPerPixel??(+track.max-track.min)/field.clientWidth
    let position=+track.value,lastX=e.clientX
    let moved=false,changed=false,frame=0,queued=false
    const flush=()=>{
      frame=0
      if(!queued)return
      queued=false
      track.dispatchEvent(new Event('input',{bubbles:true}))
    }
    track.setPointerCapture(e.pointerId)
    track.onpointermove=move=>{
      if(move.pointerId!==e.pointerId)return
      const dx=move.clientX-lastX
      if(!moved&&Math.abs(dx)<3)return
      moved=true
      lastX=move.clientX
      const prev=track.value
      // Keep sub-step motion and let Shift change speed without a jump.
      position=Math.max(+track.min,Math.min(+track.max,position+dx*perPixel*(move.shiftKey?.1:1)))
      track.value=position
      if(track.value!==prev){
        changed=true
        queued=true
        if(!frame)frame=requestAnimationFrame(flush)
      }
    }
    track.onpointerup=up=>{
      if(!moved&&up.pointerId===e.pointerId){value.focus();value.select()}
    }
    track.onlostpointercapture=()=>{
      if(frame){cancelAnimationFrame(frame);frame=0}
      queued=false
      track.onpointermove=track.onpointerup=null
      if(changed)track.dispatchEvent(new Event('change',{bubbles:true}))
    }
  })
  return box
}

export function bindSkinFields(root){
  for(const row of root.querySelectorAll('.sk-row')){
    const track=row.querySelector('[type=range]'),value=row.querySelector('[type=number]')
    const line=row.firstElementChild,reset=line.querySelector('button')
    const box=stepper(track,value,line.querySelector('span'),line.querySelector('label').textContent,direction=>{
      value.value=Number(track.value)+direction*Number(track.step)
      value.dispatchEvent(new Event('change'))
    })
    value.addEventListener('focus',()=>value.select())
    line.insertBefore(box,reset)
  }
}
