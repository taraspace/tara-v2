import {Vector3} from 'three'
import {gazeFrame,gazeAt} from '../posing/gaze-target.js'
import {setGaze} from './gaze.js'
import {attr,button,div,h,info,section} from './ui.js'

// A temporary editing aid. Only the ordinary expression goes into
// the undo checkpoint, saved project and exports.
export function aimAtTarget(ctx){
  const goal=ctx.gazeGoal
  if(!goal||ctx.motion.active||ctx.motion.dynamic)return
  const eyes=gazeFrame(ctx.fitIdentity(false,ctx.s))
  const gaze=gazeAt(eyes,goal.point)
  goal.status=!gaze?'Target out of view. Kept the last gaze.':
    gaze.limited?'Held at the eye travel limit.':'Holding a fixed point.'
  if(gaze)setGaze(ctx.s.head,gaze.x,gaze.y)
}

export function worldTarget(ctx){
  const status=info('')
  const fields=['X','Y','Z'].map(axis=>attr(h('input','eye-number'),{
    type:'number',step:'any','aria-label':'World '+axis+' (cm)'
  }))
  const fill=point=>point.toArray().forEach((v,i)=>{fields[i].value=Math.round(v*1000)/10})
  const camera=()=>ctx.stage.camera.position.clone().sub(ctx.stage.figure.group.position)
  fill(ctx.gazeGoal?.point??camera())
  const snap=button('Use camera position',()=>fill(camera()),'','secondary','Copy once, without following the camera')
  const hold=button('Hold target',()=>{
    const values=fields.map(f=>f.valueAsNumber)
    if(!values.every(Number.isFinite))return ctx.notify('Enter all three coordinates.',true)
    if(ctx.motion.active||ctx.motion.dynamic)return ctx.notify('Stop playback to set a static gaze.')
    const point=new Vector3().fromArray(values).multiplyScalar(.01)
    if(!gazeAt(gazeFrame(ctx.model),point))return ctx.notify('Choose a point in front of the face.')
    ctx.eyes.set('off')
    ctx.edit(()=>{
      ctx.gazeGoal={point}
      aimAtTarget(ctx)
    })
  },'','primary')
  const release=button('Release',()=>{ctx.gazeGoal=null;ctx.refresh()},'','secondary')
  ctx.watch(()=>{
    release.disabled=!ctx.gazeGoal
    status.textContent=ctx.gazeGoal?.status??'Set a fixed point in front of the face.'
    hold.querySelector('span').textContent=ctx.gazeGoal?'Update target':'Hold target'
  })
  return section(ctx,'World target',[
    div('eye-coord',fields.map((field,i)=>h('label','','XYZ'[i],field)),'cm'),
    div('eye-line',snap,release),hold,status
  ])
}
