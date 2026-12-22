import {button,info,row,section,select,slider,toggle} from '../app/ui.js'
import {commitCurl,curlSettings,curlStroke,presets} from './lock-curl.js'

// Stage settings locally. A single press settles the entire lock selection
// and records one undo checkpoint, regardless of the number of settings.
export function curlPanel(ctx,ui,ready){
  const studio=ctx.stage.figure.studio
  const settings=ui.curlDraft??=curlSettings({preset:'hollywood'})
  const preset=select('Curl preset',Object.keys(presets).map(k=>[k,k[0].toUpperCase()+k.slice(1)]),settings.preset,k=>{
    Object.assign(settings,presets[k],{preset:k})
    ctx.refresh()
  })
  const direction=select('Curl direction',[['mirror','Mirrored'],['reverse','Reverse mirror'],
    ['left','Left'],['right','Right']],settings.direction,v=>settings.direction=v)
  const controls=[
    ['radius','Curl radius',.1,36,.1,'mm'],['pitch','Length per turn',24,400,1,'mm'],
    ['start','Curl start',0,.94,.01],['phase','Tip phase',-360,360,1,'°'],
    ['roll','Roll ends',-35,45,1,'mm'],['flatness','Flatness',0,1,.01],['tip','Tip radius scale',0,2,.01],['variation','Lock variation',0,1,.01]
  ].map(([key,label,min,max,step,unit])=>slider(ctx,{label,min,max,step,unit},()=>settings[key],v=>settings[key]=v))
  const apply=button('Apply curls',()=>{
    if(!ready()||ctx.motion?.active||ctx.motion?.dynamic)return
    try{
      const {stroke,changed,limited}=curlStroke(studio.styled,ctx.s.look.groom.lockGroups,settings,ui)
      ctx.edit(s=>{commitCurl(s.look.groom,stroke);studio.refresh()},'commit',{scene:false})
      ctx.notify('Curled '+changed+' groups.'+(limited?' Increased pitch on '+limited+' to fit strand resolution.':''))
    }catch(error){ctx.error(error)}
  },'','secondary fill')
  ctx.watch(()=>apply.disabled=!ready()||!!ctx.motion?.active||!!ctx.motion?.dynamic)
  return section(ctx,'Curl locks',[
    info('Uses the current Section and Lock group. Start at 0.5 to curl the lower half. Undo before trying another setting.'),
    row('Preset',preset),row('Direction',direction),...controls,
    toggle('Keep strand length',settings.keepLength,v=>settings.keepLength=v),apply
  ])
}
