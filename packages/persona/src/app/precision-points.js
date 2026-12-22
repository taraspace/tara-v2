import {propertyNumber} from './inspector.js'
import {isRigged} from '../rig/schema.js'
import {curves,groups,definition,locationName,newPoints} from '../precision/features.js'
import {maxPoints} from '../head/precision.js'
import {button,choose,div,info,pressed,section,select,slider,titleRow,toggle,clamp} from './ui.js'

const points=ctx=>ctx.s.head.precision?.points??{}
const layer=s=>s.head.precision??={version:1,strength:1,points:{}}
const pair=(ctx,id)=>ctx.body.head.mirrorVertex(id)
const selected=ctx=>ctx.precision.vertex
export function offset(ctx,id=selected(ctx),s=ctx.s){
  return s.head.precision?.points?.[id]??[0,0,0,definition.get(id)?.r??definition.get(pair(ctx,id))?.r??22]
}
function targets(ctx,id){
  const other=pair(ctx,id)
  return ctx.precision.mirror&&id!==other?[id,other]:[id]
}
function write(ctx,values,phase='commit',panel=false){
  const id=selected(ctx),ids=targets(ctx,id)
  if(ids.some(i=>!ctx.body.head.canDetail(i)))return ctx.notify('Choose a point on the editable face.')
  if(new Set([...Object.keys(points(ctx)).map(Number),...ids]).size>maxPoints)return ctx.notify('Point limit reached. Clear a point first.')
  const [x,y,z,r]=values.map(v=>+v.toFixed(3))
  ctx.edit(s=>{
    const dest=layer(s).points
    dest[id]=[ctx.precision.mirror&&pair(ctx,id)===id?0:x,y,z,r]
    if(ids.length>1)dest[ids[1]]=[-x,y,z,r]
  },phase,{panel})
}
export function selectPoint(ctx,id){
  ctx.precision.vertex=id
  ctx.adding=false
  ctx.inspector.select({
    key:'vertex:'+id,title:locationName(ctx.body.head,id),icon:'Focus',
    valid:()=>!isRigged(ctx.s)&&ctx.precision?.vertex===id,
    render:watch=>div('pad stack',titleRow('Control point · mm'),
      ['Horizontal','Vertical','Depth','Radius'].map((label,i)=>
        propertyNumber(watch,label,()=>offset(ctx,id)[i],value=>{
          const next=offset(ctx,id).slice()
          next[i]=value
          write(ctx,next)
        },()=>({min:i===3?4:-20,max:i===3?90:20,disabled:i===0&&ctx.precision.mirror&&id===pair(ctx,id)}))))
  })
}
export function addPoint(ctx,id){
  const head=ctx.body.head
  if(targets(ctx,id).some(i=>!head.canDetail(i)))return ctx.notify('Choose a point on the editable face.')
  const added=newPoints(head,ctx.s.head.precision,id,ctx.precision.mirror)
  if(Object.keys(points(ctx)).length+Object.keys(added).length>maxPoints)return ctx.notify('Point limit reached. Clear a point first.')
  selectPoint(ctx,id)
  ctx.edit(s=>Object.assign(layer(s).points,added),'commit',{panel:true})
}
export function movePoint(ctx,start,d){
  write(ctx,start.map((v,i)=>i===3?v:clamp(v+d[i],-20,20)),'drag')
}
function idsFor(ctx){
  const known=groups[ctx.precision.group].flatMap(([id])=>[id,pair(ctx,id)])
  const extra=Object.keys(points(ctx)).map(Number).filter(i=>!definition.has(i)&&!definition.has(pair(ctx,i)))
  return [...new Set([...known,...extra,selected(ctx)])]
}
export function pointPanel(ctx,ui){
  const update=()=>{ctx.panel(true);ctx.repaint()}
  const mirror=toggle('Mirror',ui.mirror,v=>{ui.mirror=v;update()})
  const active=selected(ctx)
  const controls=div('pad stack',
    titleRow('Feature',button('Frame points',()=>{
      const p=ctx.model.positions
      ctx.view.detail(groups[ui.group].flatMap(([id])=>[id,pair(ctx,id)]).map(id=>p.subarray(3*id,3*id+3)))
    },'Focus','link')),
    choose('Point group',Object.keys(groups),ui.group,v=>{
      ui.group=v;selectPoint(ctx,groups[v][0][0]);update()
    },'precision-grid'),
    titleRow('Control point · '+Object.keys(points(ctx)).length+' / '+maxPoints,mirror),
    select('Point',idsFor(ctx).map(id=>[id,locationName(ctx.body.head,id)]),active,id=>{selectPoint(ctx,+id);update()}),
    div('precision-actions',
      pressed(button('Add',()=>{ctx.adding=!ctx.adding;update()},'Plus','secondary'),ctx.adding),
      button('Pin',()=>write(ctx,[0,0,0,offset(ctx)[3]]),'Pin','secondary','Reset and hold this point against nearby edits'),
      button('Clear',()=>{
        ctx.edit(s=>{for(const i of targets(ctx,active))delete layer(s).points[i]
          ui.vertex=groups[ui.group][0][0]},'commit',{panel:true})
      },'RotateCcw','secondary')),
    info(ctx.adding?'Click the face to place a control point.':'Drag a point in the preview. Hold Shift to change depth. Gold points are pinned.'))
  const fields=['Horizontal','Vertical','Depth','Radius'].map((label,i)=>slider(ctx,
    {id:'point'+i,label,min:i===3?4:-20,max:i===3?90:20,step:i===3?1:.05,unit:'mm'},
    ()=>offset(ctx)[i],(v,phase)=>{const a=offset(ctx).slice();a[i]=v;write(ctx,a,phase)},
    {saved:s=>targets(ctx,active).map(id=>offset(ctx,id,s)[i]),
      restore:base=>ctx.edit(s=>{
        for(const id of targets(ctx,active)){
          const value=offset(ctx,id,s).slice()
          value[i]=offset(ctx,id,base)[i]
          if(!base.head.precision?.points?.[id]&&value.every((v,j)=>v===offset(ctx,id,base)[j]))delete layer(s).points[id]
          else layer(s).points[id]=value
        }
      }),disabled:()=>i===0&&ui.mirror&&active===pair(ctx,active)}))
  const strength=slider(ctx,{id:'pointStrength',label:'Strength',min:0,max:100,step:1,unit:'%'},
    ()=>100*(ctx.s.head.precision?.strength??1),(v,phase)=>ctx.edit(s=>layer(s).strength=v/100,phase),{saved:s=>100*(s.head.precision?.strength??1)})
  return [controls,section(ctx,'Local adjustment',fields,true),section(ctx,'Detail layer',[
    strength,button('Clear layer',()=>{ui.vertex=groups[ui.group][0][0];ctx.edit(s=>layer(s).points={},'commit',{panel:true})},'Trash2','secondary fill')
  ],true)]
}

export function pointGuides(ctx,project,front,px){
  const active=selected(ctx),visible=new Set(idsFor(ctx).filter(i=>i===active||front(i)))
  const xy=i=>project(i).slice(0,2).map(v=>v.toFixed(1)).join(' ')
  let svg=''
  for(const chain of curves[ctx.precision.group])for(const mirror of [false,true]){
    const ids=chain.map(i=>mirror?pair(ctx,i):i)
    if(ids.every(i=>visible.has(i)))svg+='<path class="precision-curve" d="M'+ids.map(xy).join('L')+'"/>'
  }
  const [x,y]=project(active)
  svg+='<circle class="precision-radius" cx="'+x+'" cy="'+y+'" r="'+offset(ctx)[3]*px+'"/>'
  visible.delete(active);visible.add(active)
  for(const i of visible){
    const [u,v]=project(i),p=points(ctx)[i]
    const cls=i===active?' chosen':!p?'':p.slice(0,3).some(Boolean)?' paired':' pinned'
    svg+='<circle data-precision="'+i+'" class="head-point'+cls+'" cx="'+u+'" cy="'+v+'" r="'+(i===active?5.5:4)+'"><title>'+locationName(ctx.body.head,i)+'</title></circle>'
  }
  return svg
}
