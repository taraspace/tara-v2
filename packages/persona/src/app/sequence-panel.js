import {isRigged} from '../rig/schema.js'
import {labelOfClip} from '../motion/clip.js'
import {sequenceCatalog,sequenceInfo,sequencePair,templateIds,faceCSV,faceCSVTemplate,playRate} from '../motion/sequences.js'
import {readMotion} from '../motion/external.js'
import {attr,button,choose,div,download,h,icon,info,pressed,readFile,row,section,select,span,tool} from './ui.js'

export function motionWorkflow(ctx,change){
  return div('pad sequence-choice',choose('Motion workflow',[['library','Preview'],['sequence','Creator sequences']],
    wantsSequences(ctx)?'sequence':'library',v=>change(v==='sequence')))
}
export function wantsSequences(ctx){
  return ctx.tab==='Pose'&&ctx.sub==='Motion'&&(ctx.creatorSequence??isRigged(ctx.s))
}

export function sequenceControls(ctx){
  const custom=new Map()
  let serial=0,controller='sequence',speed=playRate.default
  const controls=Object.fromEntries(['body','face'].map(kind=>[kind,{mode:'template',template:templateIds[0],specific:''}]))
  const choice=kind=>controls[kind][controls[kind].mode]
  const timing=()=>sequenceInfo(choice('body'),choice('face'),custom)
  const load=()=>sequencePair(choice('body'),choice('face'),custom)
  const available=()=>wantsSequences(ctx)&&isRigged(ctx.s)&&controller==='sequence'&&!!timing()
  const speedChange=v=>speed=Math.min(playRate.max,Math.max(playRate.min,v))
  function panel(area,api){
    area.classList.add('sequence-panel')
    const rigged=isRigged(ctx.s)
    const selector=select('Animation controller',[['none','None'],['sequence','Anim Sequence'],['live','Live Link · Unreal only']],
      rigged?controller:'none',value=>{controller=value;api.change()})
    const list=selector.querySelector('select')
    list.disabled=!rigged
    list.querySelector('option[value=live]').disabled=true
    area.append(div('pad stack',row('Controller',selector)))
    const bar=div('sequence-transport')
    ctx.dom.host.parentElement.append(bar)
    if(!rigged){
      area.append(div('pad stack',info('Create a rig to use the Creator timeline. Preview also works before rigging.'),
        button('Go to rigging',()=>ctx.switchSub('Rigging'),'Bone','secondary fill')))
      bar.append(span('','Playback disabled until a rig is created'))
      return ()=>{}
    }
    if(controller==='none'){
      area.append(div('pad',info('Animation is off. The editor displays your authored pose.')))
      bar.remove()
      return ()=>{}
    }
    async function file(kind){
      const f=await readFile(kind==='body'?'.glb,.fbx':'.csv')
      if(!f)return
      api.pause()
      let imported
      await ctx.task('Reading '+kind+' sequence…',async()=>{
        if(f.size>(kind==='body'?256:40)*1e6)throw Error('The selected file is too large.')
        if(kind==='face')imported=faceCSV(await f.text(),ctx.body.head.rawControls,f.name)
        else{
          const clip=await readMotion(await f.arrayBuffer(),f.name)
          const {fps,frames,length}=clip
          imported={body:{asset:f.name,fps,frames,length},clip}
        }
      })
      if(imported){
        const id='file_'+(++serial)
        custom.set(id,imported);controls[kind].specific=id;controls[kind].mode='specific'
        api.change()
      }
    }
    for(const [kind,title] of [['body','Body'],['face','Face']]){
      const c=controls[kind]
      const id=choice(kind)
      const kindChooser=choose(title+' animation type',[['template','Template'],['specific','Specific']],c.mode,v=>{
        c.mode=v;api.change()
      })
      const items=[['','None']]
      if(c.mode==='template')for(const key of templateIds)items.push([key,labelOfClip(key)])
      else {
        for(const key of templateIds)if(sequenceCatalog[key][kind])items.push([key,sequenceCatalog[key][kind].asset])
        for(const [key,data] of custom)if(data[kind])items.push([key,data[kind].asset])
      }
      const field=select(title+' sequence',items,id,key=>{c[c.mode]=key;api.change()})
      const meta=timing()?.[kind]
      const sub=span('sequence-meta',meta?meta.frames+' keys · '+Number(meta.fps.toFixed(3))+' fps · '+(meta.length??(meta.frames-1)/meta.fps).toFixed(3)+' s':id?'This template has no '+kind+' keys.':'Use the authored '+kind+' pose.')
      if(meta)sub.title=field.querySelector('select').title=meta.asset
      const parts=[kindChooser,field,sub]
      if(c.mode==='specific'){
        parts.push(button(kind==='face'?'Import face CSV':'Import GLB or FBX',()=>file(kind),'Upload','secondary fill'))
        if(kind==='face')parts.push(button('Download channel template',()=>download(faceCSVTemplate(ctx.body.head.rawControls),'face-curves.csv','text/csv'),'Download','link'))
      }
      area.append(section(ctx,title+' animation',parts,true))
    }
    const rate=attr(h('input','sequence-speed'),{type:'number',min:playRate.min,max:playRate.max,step:'any','aria-label':'Play rate'})
    rate.value=String(speed)
    rate.onchange=()=>{if(rate.value&&Number.isFinite(+rate.value))speedChange(+rate.value);rate.value=String(speed)}
    rate.onkeydown=e=>{if(e.key==='Enter')rate.blur()}
    const keep=button('Keep paired frame',api.keep,'Check','secondary fill')
    const focus=div('sequence-focus',button('Body',()=>ctx.focus('far'),'PersonStanding','secondary'),
      button('Face',()=>ctx.focus('head'),'ScanFace','secondary'))
    const label=timing()?.body?'Body':'Face'
    area.append(div('pad stack',row('Play rate · 0.05–10×',rate),focus,keep,
      info(available()?label+' keys set the timeline. The other sequence holds its last key. Keeping a frame saves the pose, without embedding the sequence files.':'Choose a body or face sequence to enable playback.')))
    const forward=tool('Play','Play animation',()=>api.transport(1),'forward')
    const reverse=tool('Play','Play in reverse',()=>api.transport(-1),'reverse')
    const stop=tool('Square','Stop animation',api.stop)
    const time=attr(h('input','motion-time'),{type:'range',min:0,step:'any','aria-label':'Sequence time'})
    const clock=span('motion-clock'),frame=span('motion-frames')
    let resume=0,drag=false
    time.onpointerdown=e=>{
      if(e.button!==0)return
      drag=true;resume=api.state().direction;api.pause()
      time.setPointerCapture(e.pointerId)
    }
    time.oninput=()=>api.seek(+time.value)
    const finish=()=>{
      if(!drag)return
      drag=false
      const dir=resume;resume=0
      if(dir)api.resume(dir,+time.value)
    }
    time.onpointerup=time.onlostpointercapture=time.onpointercancel=finish
    bar.append(reverse,forward,stop,time,clock,frame)
    return ()=>{
      if(!bar.isConnected)return
      const {direction,t,loading,active}=api.state()
      const meta=timing(),len=meta?.length||0
      for(const b of [reverse,forward,stop,time])b.disabled=!meta
      keep.disabled=!meta||loading||!active
      time.max=String(len)
      if(!drag)time.value=String(t)
      time.style.setProperty('--progress',(len?100*t/len:0)+'%')
      time.setAttribute('aria-valuetext',t.toFixed(3)+' seconds')
      clock.textContent=loading?'Loading…':t.toFixed(2)+' / '+len.toFixed(2)+' s'
      frame.textContent=meta?'Key '+Math.min(meta.frames,Math.round(t*meta.fps)+1)+' / '+meta.frames:''
      for(const [btn,dir,action] of [[reverse,-1,'Play in reverse'],[forward,1,'Play animation']]){
        const playing=direction===dir
        if(btn.dataset.playing!==String(playing)){
          btn.dataset.playing=String(playing)
          btn.replaceChildren(icon(playing?'Pause':'Play'))
          btn.setAttribute('aria-label',btn.title=playing?'Pause animation':action)
          pressed(btn,playing)
        }
      }
    }
  }
  return {panel,timing,available,load,get key(){return [choice('body'),choice('face')]},get rate(){return speed}}
}
