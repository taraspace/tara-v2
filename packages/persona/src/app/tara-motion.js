// Movement for the Tara body: each frame is one evaluate() of the engine.
// Playing never edits the character; stopping draws the chosen pose again.
import {div,button,info,pressed} from './ui.js'

const HOLD=3,MOVE=2.2
const flow=['mountain','chair','warrior','triangle','dog','seat','tree','mountain']
export const taraClips={
  idle:{label:'Idle breathing'},
  yoga:{label:'Yoga flow',poses:flow}
}
const ease=t=>t*t*(3-2*t)
// A slow breath through the chest, a smaller counter move of the head and arms.
function breathe(angles,time){
  const breath=Math.sin(time*Math.PI/2),sway=Math.sin(time*Math.PI/5)
  const add=(bone,x,y,z)=>{
    const [a=0,b=0,c=0]=[0,1,2].map(i=>Number(angles[bone]?.[i]??0))
    angles[bone]=[a+x,b+y,c+z]
  }
  add('spine03',-1.4*breath,0,.5*sway)
  add('spine02',-.9*breath,0,0)
  add('neck01',1.1*breath,.8*sway,-.3*sway)
  add('upperarm01.L',0,0,1.1*breath)
  add('upperarm01.R',0,0,-1.1*breath)
  return angles
}
export function taraFrame(ctx,clip,time){
  const s=ctx.s,values={...ctx.body.defaults,...s.targets}
  let pose=s.pose,mix=null
  const poses=taraClips[clip].poses
  if(poses){
    const step=HOLD+MOVE,at=time%(step*(poses.length-1)),i=Math.floor(at/step),into=at-i*step-HOLD
    pose=poses[i]
    if(into>0)mix={to:poses[i+1],t:ease(into/MOVE)}
  }
  const frame=ctx.body.evaluate(values,pose,{
    angles:breathe({...s.angles},time),translations:s.translations,amount:poses?1:s.amount/100,mix
  })
  return {...frame,values:{...values,height:frame.height},stature:frame.height}
}
let playing=null
function stop(redraw=true){
  if(!playing)return
  const {ctx,request,paint}=playing
  cancelAnimationFrame(request)
  playing=null
  paint()
  if(redraw&&ctx.s.engine==='tara')ctx.draw()
}
export function taraMotionPanel(ctx){
  const buttons={}
  const paint=()=>{for(const [id,b] of Object.entries(buttons))pressed(b,playing?.clip===id)}
  const stack=div('pad stack')
  for(const [id,clip] of Object.entries(taraClips)){
    buttons[id]=button(clip.label,()=>{
      const same=playing?.clip===id
      stop(same)
      if(same)return
      const started=performance.now()
      playing={ctx,clip:id,paint,request:0}
      const tick=now=>{
        // Leaving the tab or the character ends the movement.
        if(ctx.s.engine!=='tara'||ctx.tab!=='Pose'||ctx.sub!=='Motion'||!stack.isConnected)return stop()
        try{ctx.stage.update(taraFrame(ctx,id,Math.max(0,now-started)/1000),ctx.s.look,false)}
        catch(e){stop(false);return ctx.error(e)}
        playing.request=requestAnimationFrame(tick)
      }
      playing.request=requestAnimationFrame(tick)
      paint()
    },'Play','secondary fill')
    stack.append(buttons[id])
  }
  stack.append(button('Stop',()=>stop(),'Square','secondary fill'),info('Press a movement again, or Stop, to return to your pose.'))
  paint()
  return div('param-body',stack)
}
