import {smoothRegions} from '../head/smoothing.js'
import {button,choose,div,info,slider,titleRow,toggle} from './ui.js'

export function smoothingPanel(ctx,ui){
  const brush=ui.brush??={radius:12,strength:40,mirror:false,mode:'Smooth'}
  function select(mode){
    brush.mode=mode
    ctx.adding=mode!=='Orbit'
    if(!ctx.adding)return
    if(ctx.dom.finder.active)ctx.dom.finder.change()
    ctx.eyes.set('off')
    if(!ctx.body.head.picker)ctx.body.head.enablePicking().catch(ctx.error)
    if(ctx.dom.references.active)ctx.notify('Close References to brush the face.')
    else if(ctx.comparing)ctx.notify('End comparison to brush the face.')
  }
  // Only entering this tool explicitly arms a stroke. Redrawing the panel
  // after Escape, undo or selecting Orbit must leave navigation enabled.
  if(ui.armSmooth){
    delete ui.armSmooth
    select('Smooth')
  }
  const active=ctx.adding?brush.mode:'Orbit'
  const change=mode=>{select(mode);ctx.panel(true);ctx.repaint()}
  const hint={
    Smooth:'Press and hold on the face to smooth a spot, or drag to brush. Esc cancels the stroke.',
    Restore:'Hold or drag to bring back the surface under local smoothing. Esc cancels the stroke.',
    Orbit:'Choose Smooth or Restore to brush the face. Hold Alt and drag to rotate in either mode.',
    Paint:'Drag to add regional smoothing on the cheeks, chin or forehead. Esc cancels the stroke.',
    Erase:'Drag to reduce regional smoothing on the cheeks, chin or forehead. Esc cancels the stroke.'
  }
  const areas=smoothRegions.map(id=>{
    const read=s=>s.head.smoothing?.[id]??0
    return slider(ctx,{label:id[0].toUpperCase()+id.slice(1),min:0,max:100,unit:'%'},
      ()=>read(ctx.s),(value,phase)=>ctx.edit(s=>{(s.head.smoothing??={})[id]=value},phase),{saved:read})
  })
  const field=(key,label,min,max,unit)=>slider(ctx,{label,min,max,unit},()=>brush[key],v=>{brush[key]=v;ctx.guides.paint()})
  const local=button('Clear local smoothing',()=>ctx.edit(s=>{delete s.head.localSmoothing}),'RotateCcw','link')
  const paint=button('Clear paint',()=>ctx.edit(s=>{
    const layer=s.head.smoothing
    if(!layer)return
    delete layer.paint
    if(!Object.keys(layer).length)delete s.head.smoothing
  }),'RotateCcw','link')
  ctx.watch(()=>{
    local.disabled=!ctx.s.head.localSmoothing
    paint.disabled=!ctx.s.head.smoothing?.paint
  })
  return div('pad stack',
    titleRow('Local brush',toggle('Mirror',brush.mirror,v=>{brush.mirror=v})),
    choose('Brush mode',[['Smooth','Smooth','Brush'],'Restore',['Orbit','Orbit','Orbit']],active,change,'smooth-modes'),
    info(hint[active]),
    field('radius','Radius',2,40,'mm'),field('strength','Strength',1,100,'%'),
    local,
    titleRow('Regional smoothing',paint),
    choose('Regional brush',['Paint','Erase'],active,change),
    ...areas,
    button('Reset all smoothing',()=>ctx.edit(s=>{delete s.head.smoothing;delete s.head.localSmoothing}),'RotateCcw','secondary fill'))
}
