import {eyeMotion} from '../portrait/eye-motion.js'
import {div,span,choose,tool,pressed,clamp} from './ui.js'
import './gaze.css'

// One playback clock per editor. Mode belongs to the viewport, never to
// the editable face. A new project or an export can suspend the preview.
export function eyePlayback(canvas,draw){
  let mode='off',lastMode='idle',step,raf=0,last=0,paused=0,point=null,host
  const quick=tool('Eye','Animate eyes',()=>set(mode==='off'?lastMode:'off'),'puck eye-toggle')
  const modes=choose('Eye motion',[['off','Off'],['idle','Idle'],['follow','Follow cursor']],mode,set,'eye-modes')
  const control=div('eye-playback',span('','Eye motion'),modes)
  control.title='Preview glances and blinks around your gaze. Saved poses stay unchanged.'
  const sync=()=>{
    pressed(quick,mode!=='off')
    for(const b of modes.children)pressed(b,b.dataset.id===mode)
  }
  function move(e){
    if(e.buttons||!e.isPrimary)return
    const r=host.getBoundingClientRect()
    point={x:clamp((.5-(e.clientX-r.left)/r.width)*1.32,-.66,.66),
           y:clamp((.5-(e.clientY-r.top)/r.height)*.94,-.47,.47)}
  }
  function leave(){point=null}
  function tick(now){
    raf=0
    if(paused||mode==='off'||document.hidden)return
    const dt=last?Math.min(.066,(now-last)/1000):0
    last=now
    draw(step(dt,point))
    raf=requestAnimationFrame(tick)
  }
  function reset(){
    cancelAnimationFrame(raf)
    raf=0;last=0;point=null
    host?.removeEventListener('pointermove',move)
    host?.removeEventListener('pointerleave',leave)
    host=null
    if(mode!=='off'&&!paused&&!document.hidden){
      if(mode==='follow'){
        host=canvas()
        host.addEventListener('pointermove',move)
        host.addEventListener('pointerleave',leave)
      }
      raf=requestAnimationFrame(tick)
    }else draw(null)
  }
  function set(value){
    if(value===mode||!['idle','follow','off'].includes(value))return
    if(mode==='off')step=eyeMotion(Math.floor(Math.random()*0xffffffff))
    mode=value
    if(mode!=='off')lastMode=mode
    sync();reset()
  }
  async function still(fn){
    if(mode==='off')return fn()
    paused++;reset()
    try{return await fn()}finally{paused--;reset()}
  }
  document.addEventListener('visibilitychange',()=>{if(mode!=='off')reset()})
  sync()
  return {control,quick,set,still,get mode(){return mode}}
}
