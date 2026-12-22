// ColorPicker and DraggableFloatingPanel are the unchanged NixieFX b93e26c
// components. Keep Humanoit's edit transactions outside the donor code.
import {createRoot} from 'react-dom/client'
import {ColorPicker} from './vfx-editor/editor/components/ColorPicker'
import {div,span} from '../ui.js'
import './picker.css'

export function nixiePicker(ctx,label,read,write,disabled){
  const host=div('pg-picker-mount')
  const root=createRoot(host)
  let dragging=false,value,off
  function start(event){
    if(event.target.closest('.pg-color-sv,.pg-color-hue'))dragging=true
  }
  function finish(){
    if(!dragging)return
    dragging=false
    if(ctx.pending)ctx.edit(()=>{},'end',{scene:false})
  }
  const change=hex=>{if(!disabled?.())write(hex,dragging?'drag':'commit')}
  // React portal events bubble through this span even when the panel
  // is mounted at the editor root outside the scrolling inspector.
  const identify=el=>el?.querySelector('button')?.setAttribute('aria-label',label)
  ctx.watch(()=>{
    const next=read(),locked=disabled?.()??false
    if(next===value&&locked===off)return
    value=next
    off=locked
    // Unmount any open portal when a plate switch is turned off.
    if(off){
      root.render(<button type="button" className="pg-swatch" aria-label={label} disabled style={{'--c':value}}/>)
      return
    }
    root.render(<span ref={identify} onPointerDownCapture={start} onPointerUp={finish}
      onPointerCancel={finish} onLostPointerCapture={finish}>
      <ColorPicker value={value} onChange={change}/>
    </span>)
  })
  ctx.pickerCleanups.push(()=>{root.unmount()})
  return div('color-row',span('line-label',label),host)
}
