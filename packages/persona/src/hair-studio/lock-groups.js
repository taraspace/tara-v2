import {Matrix4,Vector3} from 'three'
import {attr,button,choose,div,h,info,pressed,section,select,span,toggle,tool} from '../app/ui.js'
import {guides,N,stride,validLockGroupName} from './curves.js'

// An absent mask allows every guide. An empty mask protects every guide.
// Adding to a fresh selection starts from the stroke. Removing starts from all.
export function selectGuides(current,ids,mode,count=guides){
  if(mode==='Replace')return new Set(ids)
  const next=new Set(current)
  if(!current&&mode==='Remove')for(let i=0;i<count;i++)next.add(i)
  for(const id of ids)mode==='Remove'?next.delete(id):next.add(id)
  return next
}

// Draw the fitted guide paths over the canvas, so they cannot enter a photo,
// library thumbnail, depth query or export. No extra render pass is needed.
function guideOverlay(stage,ui){
  const studio=stage.figure.studio,host=stage.renderer.domElement.parentElement
  const layer=attr(h('canvas'),{'aria-hidden':'true'}),ink=layer.getContext('2d')
  layer.style.pointerEvents='none'
  const vp=new Matrix4(),v=new Vector3(),last=new Vector3(),delta=new Vector3()
  let trimmed,ends
  function paint(){
    const {camera,model}=stage,{root,styled,view}=studio
    const show=ui.guideFilter?.size&&root.visible&&styled&&view&&!studio.simulation&&!model?.preview&&!model?.hairPlayback
    layer.style.display=show?'block':'none'
    if(!show)return
    const w=host.clientWidth,h=host.clientHeight,ratio=Math.min(devicePixelRatio,2)
    if(!w||!h)return
    if(layer.width!==Math.ceil(w*ratio))layer.width=Math.ceil(w*ratio)
    if(layer.height!==Math.ceil(h*ratio))layer.height=Math.ceil(h*ratio)
    ink.setTransform(ratio,0,0,ratio,0,0)
    ink.clearRect(0,0,w,h)
    vp.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse).multiply(root.matrixWorld)
    // A cut shortens followers while leaving the source guide intact.
    // Stop the overlay at the furthest surviving point of each lock.
    const {times,ids}=view.fibers
    if(trimmed!==times){
      trimmed=times
      ends=times?new Float32Array(styled.out.length/stride):null
      if(times)for(let i=0;i<ids.length;i++)
        ends[ids[i]]=Math.max(ends[ids[i]],times[(i+1)*N-1])
    }
    ink.beginPath()
    for(const id of ui.guideFilter){
      if(id>=styled.out.length/stride||ui.zone&&styled.zones[id]!==ui.zone)continue
      const end=ends?.[id]??N-1
      let move=true
      for(let j=0;j<=Math.ceil(end);j++){
        v.fromArray(styled.out,id*stride+j*3)
        v.add(delta.fromArray(view.motion.image.data,(id*N+j)*4))
        if(j>end)v.lerp(last,j-end)
        last.copy(v)
        v.applyMatrix4(vp)
        if(v.z< -1||v.z>1){move=true;continue}
        const x=(1+v.x)*w*.5,y=(1-v.y)*h*.5
        if(move)ink.moveTo(x,y)
        else ink.lineTo(x,y)
        move=false
      }
    }
    ink.lineWidth=2.6;ink.strokeStyle='#15172380';ink.stroke()
    ink.lineWidth=1.2;ink.strokeStyle='#73ffddd9';ink.stroke()
  }
  host.append(layer)
  stage.onRender.add(paint)
  return {paint,dispose(){stage.onRender.delete(paint);layer.remove()}}
}

export function lockGroups(ctx,ui,area){
  const groom=ctx.s.look.groom,studio=ctx.stage.figure.studio
  const count=studio.styled?.out.length/stride||guides
  const groups=groom.lockGroups??[],selecting=ui.tool==='Select'
  if(ui.groupOwner!==groom||ui.groupAsset!==studio.asset){
    ui.groupOwner=groom;ui.groupAsset=studio.asset
    ui.groupIndex=-1;ui.guideFilter=ui.showGroup=undefined
    ui.groupMode='Replace'
  }
  let overlay,disposed=false
  const stale=()=>disposed||ctx.s.look.groom!==groom||ui.groupAsset!==studio.asset
  const status=span('hint'),editor=div('stack')
  const mask=select('Lock group',[['all','All guides'],['selection','Current selection'],
    ...groups.map((group,i)=>[i,group.name+' · '+group.guides.length])],'all',recall)
  mask.style.flex='1'
  const dropdown=mask.querySelector('select')
  dropdown.options[1].disabled=true
  const choices=choose('Selection mode',['Replace','Add','Remove'],ui.groupMode,value=>{
    ui.groupMode=value
    for(const el of choices.children)pressed(el,el.dataset.id===value)
  })
  const preview=toggle('Show selected guides',ui.showGroup??selecting,checked=>{
    ui.showGroup=checked
    refresh()
  })
  const name=attr(h('input','hair-name'),{'aria-label':'Lock group name',maxlength:64,placeholder:'Group name'})
  name.value=groups[ui.groupIndex]?.name??''
  const save=button('Save group',()=>write(false),'','secondary')
  const remove=tool('Trash2','Delete lock group',()=>write(true))
  const copy=tool('Copy','Make a new group from this selection',()=>{
    ui.groupIndex=-1;name.value='';refresh();name.focus()
  })
  const hint=info('')
  name.oninput=refresh
  name.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();save.click()}}
  editor.append(div('groom-row hair-save',name,save),hint)
  const box=section(ctx,'Lock groups',[
    div('groom-row',mask,div('library-actions',copy,remove)),selecting&&choices,preview,editor
  ],selecting,status)
  if(selecting)box.open=true
  area.append(box)

  function recall(value){
    if(stale()||value==='selection')return
    ui.groupIndex=value==='all'?-1:Number(value)
    const group=groups[ui.groupIndex]
    ui.guideFilter=group?new Set(group.guides):undefined
    name.value=group?.name??''
    refresh()
    ctx.refresh()
  }
  function refresh(){
    const ids=ui.guideFilter,group=groups[ui.groupIndex],value=name.value.trim()
    const zones=studio.styled?.zones
    const active=ids&&ui.zone&&zones?[...ids].filter(id=>zones[id]===ui.zone).length:ids?.size
    const same=group&&ids&&ids.size===group.guides.length&&group.guides.every(id=>ids.has(id))
    dropdown.value=!ids?'all':same?String(ui.groupIndex):'selection'
    dropdown.options[1].hidden=dropdown.value!=='selection'
    status.textContent=ids?ids.size+' / '+count:'All guides'
    remove.hidden=!group;copy.hidden=!group
    preview.hidden=!ids?.size
    editor.hidden=!ids
    const duplicate=groups.some((g,i)=>i!==ui.groupIndex&&g.name.toLowerCase()===value.toLowerCase())
    const full=!group&&groups.length>=128
    save.querySelector('span').textContent=!group?'Save group':same&&value!==group.name?'Rename':'Update'
    save.disabled=!ids?.size||!validLockGroupName(value)||duplicate||full||same&&value===group.name
    hint.textContent=!ids?.size?'No guides selected. Select more or choose All guides.':
      duplicate||value&&!validLockGroupName(value)?'Choose a different group name.':full?'Delete a group to save another.':
      group&&!same?'Update “'+group.name+'” or make a new group.':
      active!==ids.size?active+' of '+ids.size+' selected guides in this section.':'Brushes only affect the selected guides.'
    if(ids?.size&&(ui.showGroup??selecting)){
      overlay??=guideOverlay(ctx.stage,ui)
      overlay.paint()
    }else{overlay?.dispose();overlay=null}
  }
  function write(deleting){
    if(stale()||ctx.loading||(!deleting&&save.disabled))return
    const next=groups.slice(),index=ui.groupIndex
    if(deleting){
      if(index<0)return
      next.splice(index,1)
      ui.groupIndex=-1
    }else{
      const group={name:name.value.trim(),guides:[...ui.guideFilter].sort((a,b)=>a-b)}
      ui.groupIndex=index<0?next.length:index
      next[ui.groupIndex]=group
    }
    ctx.edit(s=>{
      if(next.length)s.look.groom.lockGroups=next
      else delete s.look.groom.lockGroups
    },'commit',{scene:false,panel:true})
  }
  refresh()
  return {
    select(ids,event){
      if(stale())return
      ui.guideFilter=selectGuides(ui.guideFilter,ids,event?.shiftKey?'Add':ui.groupMode,count)
      refresh()
      ctx.refresh()
    },
    dispose(){disposed=true;overlay?.dispose()}
  }
}
