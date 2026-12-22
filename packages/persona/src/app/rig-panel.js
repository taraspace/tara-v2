import {rigTypes,isRigged,rigSlots} from '../rig/schema.js'
import {mappedPoses} from '../rig/morphs.js'
import {clips,labelOfClip} from '../motion/clip.js'
import {h,div,span,button,icon,tool,info,titleRow,section,select,toggle,attr,slider,download,clamp} from './ui.js'
import './rig-panel.css'

const remove=ctx=>ctx.task('Removing the local rig…',async()=>{
  const {removeRig}=await import('../rig/local.js')
  await removeRig(ctx)
})
const status=(name,ready)=>div('rig-state'+(ready?' bound':''),icon(ready?'LockKeyhole':'LockKeyholeOpen',15),h('strong','',name))
const size=n=>(n/1048576).toFixed(1)+' MB'
const friendly=id=>id[0].toUpperCase()+id.slice(1).replace(/([A-Z])/g,' $1').toLowerCase()
const strip=(a,b,c)=>div('rig-counts',...[[a,'Body'],[b,'Face'],[c,'Shared']].map(([value,name])=>div('',h('strong','',value),span('',name))))
export function lockedPanel(ctx){
  return div('rig-panel pad stack',status('Neutral shape locked',true),
    info('The fitted rig uses this exact shape. Remove it to change proportions or apply a different preset. You can undo removal.'),
    button('Manage rig',()=>ctx.switchTab('Pose',true,'Rigging'),'Bone','primary fill'),
    button('Remove rig',()=>remove(ctx),'LockKeyholeOpen','secondary fill'))
}
function preview(ctx){
  const poses=mappedPoses(ctx.runtime.root.head)
  const entry=()=>poses.find(p=>p.name===ctx.rigExpression)||poses.find(p=>p.name==='jawOpen')
  const amount=(s=ctx.s)=>{
    const values=Object.entries(entry().channels).sort((a,b)=>b[1]-a[1])
    const [name,peak]=values[0]
    const raw=s.head.rawExpression||{}
    const strength=peak&&raw[name]/peak
    if(!(strength>0)||Object.keys(raw).length!==values.length||!values.every(([key,x])=>Math.abs(raw[key]-x*strength)<1e-6))return 0
    return 100*strength
  }
  const show=(v,phase)=>ctx.edit(s=>{
    s.head.expression={}
    s.head.rawExpression=v>0?Object.fromEntries(Object.entries(entry().channels).map(([id,x])=>[id,x*v/100])):{}
  },phase)
  const list=select('Mapped expression',poses.map(p=>[p.name,friendly(p.name)]),entry().name,id=>{
    ctx.rigExpression=id;show(100,'commit')
  },'fill')
  return div('stack',titleRow('Mapped expression',tool('Focus','Frame expression',()=>ctx.focus('head'))),
    list,slider(ctx,{label:'Strength',min:0,max:100,step:1,unit:'%'},amount,show,{
      saved:amount,restore:base=>ctx.edit(s=>{
        s.head.expression=structuredClone(base.head.expression)
        s.head.rawExpression=structuredClone(base.head.rawExpression)
      })
    }),
    div('rig-actions',button('Apply pose',()=>show(100,'commit'),'Smile','secondary'),
      button('Neutral',()=>show(0,'commit'),'RotateCcw','secondary')))
}
function animationOptions(ctx,shapes){
  const settings=ctx.s.rig.options||{}
  const clip=settings.clip
  const assign=(options,panel=true)=>ctx.edit(s=>s.rig.options={multi:false,reel:false,clip:null,...s.rig.options,...options},'commit',{scene:false,panel})
  const list=select('Animation clip',[['','Bind pose only'],...Object.keys(clips).map(id=>[id,labelOfClip(id)])],clip?.id||'',id=>{
    assign({clip:id?{id,start:0,end:Math.min(3,clips[id].length)}:null})
  },'fill')
  const content=div('stack',titleRow('Skin influences'),select('Skin influences',[['portable','Portable · 4 weights'],['all','All weights · DCC']],settings.multi?'all':'portable',id=>{
    ctx.rigMulti=id==='all';assign({multi:ctx.rigMulti})
  },'fill'))
  if(settings.multi)content.append(info('The local assembly includes an adapter for Three.js. Use it with the GLB to load all joint weights.'),
    button('Download Three.js adapter',()=>ctx.task('Reading Three.js adapter…',async()=>{
      const {default:source}=await import('../rig/influences.js?raw')
      download(source,'influences.js','text/javascript')
    }),'FileDown','secondary fill'))
  else content.append(info('Four weights work with standard Three.js. Choose All weights for the closest match at the neck, shoulders and other moving joints.'))
  content.append(titleRow('GLB motion'),list)
  if(clip?.id){
    const {fps,length}=clips[clip.id]
    if(length>1/fps){
      const input=(key,label)=>{
        const field=attr(h('input'),{type:'number','aria-label':label,min:0,max:length,step:'any',value:+clip[key].toFixed(4)})
        field.onchange=()=>{
          const v=Number(field.value)
          const current=ctx.s.rig.options.clip
          const value=key==='start'?clamp(v,0,current.end-1/fps):clamp(v,current.start+1/fps,length)
          field.value=+value.toFixed(4)
          assign({clip:{...current,[key]:value}},false)
        }
        return h('label','rig-time',span('',label),field)
      }
      content.append(div('rig-actions',input('start','Start (s)'),input('end','End (s)')),
        div('rig-duration',span('',length.toFixed(2)+' s · '+fps+' fps'),button('Use full clip',()=>assign({clip:{id:clip.id,start:0,end:length}}),'','link')))
    }
  }
  if(shapes)content.append(toggle('Include expression review clip',!!settings.reel,v=>assign({reel:v},false)))
  content.append(button('Export animation rig',()=>ctx.task('Preparing animation rig…',async()=>{
    const {exportAsset}=await import('./export.js')
    await exportAsset(ctx,'animation')
  }),'Download','primary fill'))
  return content
}
export function rigPanel(ctx){
  const s=ctx.s,rigged=isRigged(s)
  const panel=div('rig-panel param-body')
  if(!rigged){
    const mode=ctx.rigType||'shapes'
    const group=attr(div('rig-options'),{role:'radiogroup','aria-label':'Rig type'})
    for(const [id,label] of rigTypes){
      const box=attr(h('input'),{type:'radio',name:'rig-mode',value:id,'aria-label':label})
      box.checked=id===mode
      box.onchange=()=>{ctx.rigType=id}
      group.append(h('label','rig-option',box,div('',h('strong','',label),span('',id==='shapes'?'Adds 51 fitted expressions to the GLB.':'Lightest export for skeletal animation.'))))
    }
    const create=()=>ctx.task('Building the local rig…',async()=>{
      const {buildRig}=await import('../rig/local.js')
      return ctx.eyes.still(()=>buildRig(ctx,ctx.rigType||'shapes'))
    })
    panel.append(div('pad stack',status('Editable shape',false),titleRow('Build a local rig'),
      info('Join the body and face in a neutral A-pose. The original pose and camera stay in the editor.'),
      strip('342','870','27'),group,
      button('Build rig',create,'Bone','primary fill'),
      info('Building locks shape edits. Pose, expression, materials, hair and clothing stay editable. Remove the rig at any time.')))
  }else{
    const shapes=s.rig.mode==='shapes'
    const bytes=rigSlots.reduce((v,k)=>v+(s.attachments[k]?.bytes||0),0)
    panel.append(div('pad stack',status('Rigged · 1,185 joints',true),
      div('rig-duration',span('',shapes?'51 shapes':'Joints only'),span('',bytes?size(bytes):'Built from project')),
      animationOptions(ctx,shapes),
      button('Remove rig',()=>remove(ctx),'LockKeyholeOpen','secondary fill')))
    panel.append(section(ctx,'Test expressions',preview(ctx),true))
  }
  panel.append(section(ctx,'About this rig',div('stack',
    info('Humanoit builds the rig locally from your character’s neutral shape.'),
    info('The 27 shared joints appear once. Save the project to keep the full rig. The portable GLB fits four influences per vertex.'),
    info('The 51 ARKit poses omit a separate Mouth Close. A tongue roll channel is unavailable. Play shape clips separately from facial joint tracks.')),false))
  return panel
}
