import {moods} from '../studio/rig-light.js'
import {CommandError} from './errors.js'

const elevationKeys=['keyElevation','rimElevation','fillElevation']
const colorKeys=['rimColor','fillColor']
const numberKeys=['lightAngle','keyPower','fillPower','edgePower','ambientPower','keyShadow','rimPower','rimAngle','fillAngle']
const boolKeys=['rimIndependent','fillSpot']

export function readScene(ctx){
  const look=ctx.s.look
  return {
    mood:look.light??'nocturne',
    backdrop:typeof look.backdrop==='string'?look.backdrop:null,
    lightAngle:look.lightAngle??0,
    keyElevation:Number.isFinite(look.keyElevation)?look.keyElevation:null,
    keyPower:look.keyPower??100,fillPower:look.fillPower??100,edgePower:look.edgePower??100,
    ambientPower:look.ambientPower??100,keyShadow:look.keyShadow??76,
    rimIndependent:look.rimIndependent===true,rimPower:look.rimPower??100,
    rimAngle:look.rimAngle??0,
    rimElevation:Number.isFinite(look.rimElevation)?look.rimElevation:null,
    rimColor:look.rimColor??null,
    fillSpot:look.fillSpot===true,fillAngle:look.fillAngle??45,
    fillElevation:Number.isFinite(look.fillElevation)?look.fillElevation:null,
    fillColor:look.fillColor??null,
    pointLights:[1,2].map(i=>({
      power:look['point'+i+'Power']??0,
      x:look['point'+i+'X']??(i===1?-80:80),
      y:look['point'+i+'Y']??135,
      z:look['point'+i+'Z']??60,
      color:look['point'+i+'Color']??'#ffffff'
    })),
    shade:look.shade??'studio'
  }
}

function setScene(ctx,args){
  if(args.mood!==undefined&&!Object.hasOwn(moods,args.mood))
    throw new CommandError('Unknown mood. Use nocturne, daylight, sand, graphite or softbox.')
  const state=ctx.s
  ctx.edit(({look})=>{
    if(args.mood!==undefined)look.light=args.mood
    if(args.backdrop!==undefined){
      if(args.backdrop===null)delete look.backdrop
      else look.backdrop=args.backdrop
    }
    for(const key of numberKeys)if(args[key]!==undefined)look[key]=args[key]
    for(const key of elevationKeys){
      if(args[key]===null)delete look[key]
      else if(args[key]!==undefined)look[key]=args[key]
    }
    for(const key of colorKeys){
      if(args[key]===null)delete look[key]
      else if(args[key]!==undefined)look[key]=args[key]
    }
    for(const key of boolKeys)if(args[key]!==undefined)look[key]=args[key]
    for(const [i,lamp] of (args.pointLights??[]).entries()){
      const prefix='point'+(i+1)
      look[prefix+'Power']=lamp.power
      look[prefix+'X']=lamp.x;look[prefix+'Y']=lamp.y;look[prefix+'Z']=lamp.z
      if(lamp.color)look[prefix+'Color']=lamp.color
    }
  },'commit',{panel:true})
  if(ctx.s!==state)throw new CommandError('Editor rejected the scene edit. Inspect before retrying.')
  return readScene(ctx)
}

function setCamera(ctx,{focus,angle,projection,side}){
  if(projection){
    const ortho=projection==='orthographic'
    if(!!ctx.stage.camera.isOrthographicCamera!==ortho){
      ctx.stage.setProjection(ortho)
      ctx.s.camera={...ctx.s.camera,ortho}
    }
  }
  const direction=angle==='45'?'front':angle
  ctx.view.focus(focus,direction,false,side)
  if(angle==='45'){
    const {stage}=ctx
    stage.camera.position.sub(stage.orbit.target).applyAxisAngle(stage.camera.up,Math.PI/4).add(stage.orbit.target)
    stage.orbit.update()
  }
  ctx.updateView()
  const ortho=!!ctx.stage.camera.isOrthographicCamera
  return {focus,angle,projection:ortho?'orthographic':'perspective',ortho}
}

function setMotion(ctx,{action,time}){
  switch(action){
    case 'play':ctx.motion.play();break
    case 'pause':ctx.motion.pause();break
    case 'stop':ctx.motion.stop();break
    case 'seek':
      if(!Number.isFinite(time))throw new CommandError('Supply time in seconds for seek.')
      ctx.motion.seek(time)
      break
    case 'turntable':ctx.view.turntable();break
  }
  return {action,playing:!!ctx.motion.active,time:Number.isFinite(time)?time:null,spinning:!!ctx.view.spin}
}

export function run(ctx,name,args,{signal}={}){
  signal?.throwIfAborted?.()
  switch(name){
    case 'humanoit_get_scene':return readScene(ctx)
    case 'humanoit_set_scene':return setScene(ctx,args)
    case 'humanoit_set_camera':return setCamera(ctx,args)
    case 'humanoit_set_motion':return setMotion(ctx,args)
    default:throw new CommandError('Unknown scene operation.')
  }
}
