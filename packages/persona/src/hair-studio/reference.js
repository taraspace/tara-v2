import {attr,button,choose,div,info,pressed,readFile,section,slider,span,tool} from '../app/ui.js'
import './reference.css'

// Each open document keeps its own origin object across undo, save and tab
// switches. A copied project can share the same history ID but not its photos.
const sessions=new WeakMap()
const initial=()=>({size:100,x:0,y:0,angle:0})
const bounds={size:[1,800],x:[-500,500],y:[-500,500],angle:[-180,180]}

// Both position and size use a percentage of viewport height. This makes
// the transform independent of pixel ratio and of the inspector's width.
export function alignPhoto(view,[a,b,c,d]){
  const x=b.x-a.x,y=b.y-a.y,u=d.x-c.x,v=d.y-c.y
  const length=x*x+y*y
  if(!length||!(u*u+v*v))return
  const cos=(x*u+y*v)/length,sin=(x*v-y*u)/length
  const dx=view.x-a.x,dy=view.y-a.y
  const next={
    x:c.x+cos*dx-sin*dy,y:c.y+sin*dx+cos*dy,
    size:view.size*Math.hypot(cos,sin),
    angle:(view.angle+Math.atan2(sin,cos)*180/Math.PI+540)%360-180
  }
  if(Object.entries(bounds).every(([key,[lo,hi]])=>next[key]>=lo&&next[key]<=hi))return next
}

async function photo(file,signal){
  if(file.size>32e6)throw Error('Choose a photo smaller than 32 MB.')
  const header=new Uint8Array(await file.slice(0,12).arrayBuffer())
  const type=header[0]===137&&header[1]===80?'image/png':header[0]===255&&header[1]===216?'image/jpeg':
    String.fromCharCode(...header.slice(8))==='WEBP'?'image/webp':null
  if(!type)throw Error('Choose a PNG, JPEG or WebP photo.')
  if(signal.aborted)return
  const image=new Image(),url=URL.createObjectURL(file.slice(0,file.size,type))
  const cancel=()=>image.removeAttribute('src')
  signal.addEventListener('abort',cancel,{once:true})
  try{
    image.alt='';image.draggable=false;image.src=url
    await image.decode()
    if(image.naturalWidth*image.naturalHeight>48e6)throw Error()
    return image
  }catch{
    throw Error('Choose a readable photo up to 48 megapixels.')
  }finally{
    signal.removeEventListener('abort',cancel)
    URL.revokeObjectURL(url)
  }
}

// Save the literal orbit, including its distance (the stage uses that for
// orthographic zoom too). Refocusing on the hair would change the comparison.
export function saveReferenceView(ctx){
  const {crop,side,s,stage,view}=ctx
  view.stop()
  const point=view.save(crop,crop==='eyes'?ctx.eyeSelection||'both':side)
  return {point,ortho:!!stage.camera.isOrthographicCamera,fov:s.camera?.fov,
    focal:s.camera?.focal,vertical:stage.camera.fov}
}

export function restoreReferenceView(ctx,saved){
  const {stage,view,s}=ctx,{point,ortho,fov,focal}=saved
  view.stop()
  const lensChanged=s.camera?.fov!==fov||s.camera?.focal!==focal
  if(lensChanged||!!stage.camera.isOrthographicCamera!==ortho){
    // Follow the viewport's projection toggle. Keep current clipping and
    // navigation preferences. The slot and image never enter project state.
    const camera={...s.camera,ortho}
    if(fov===undefined)delete camera.fov
    else camera.fov=fov
    if(focal===undefined)delete camera.focal
    else camera.focal=focal
    s.camera=camera
    if(lensChanged)stage.setOptics(camera)
    stage.setProjection(ortho)
    ctx.inspector.refresh()
  }
  ctx.crop=point.crop
  if(point.crop==='eyes')ctx.eyeSelection=point.side
  else ctx.side=point.side
  view.restore(point)
  ctx.updateView()
  // The same horizontal lens may now occupy a taller or shorter viewport.
  return Math.tan(saved.vertical*Math.PI/360)/Math.tan(stage.camera.fov*Math.PI/360)
}

export function referenceTools(ctx,ui,area){
  const scope=ctx.origin??ctx.s
  let state=sessions.get(scope)
  if(!state){
    state={part:'whole',placements:{},opacity:50,visible:true,slots:{}}
    sessions.set(scope,state)
  }
  const canvas=ctx.stage.renderer.domElement
  const clip=div('hair-reference-crop')
  const plane=attr(div('hair-reference-plane',clip),{'aria-hidden':'true'})
  const prompt=attr(span('hair-reference-prompt'),{role:'status'})
  const pin=span('hair-reference-pin','1')
  const target=div('hair-reference-target',pin,prompt)
  let points=null,loading=null,disposed=false
  const view=()=>state.placements[state.part]??=initial()
  const aspect=()=>state.image.naturalWidth/state.image.naturalHeight*(state.part==='whole'?1:.5)
  const fit=()=>({...initial(),size:Math.max(1,Math.min(100,100*canvas.clientWidth/(canvas.clientHeight||1)/aspect())||100)})
  function showPhoto(){
    state.visible=true
    if(!state.opacity)state.opacity=50
  }
  function place(){
    if(!state.image)return
    const h=canvas.clientHeight/100,v=view(),height=h*v.size
    if(points?.length%2){
      const {x,y}=points.at(-1)
      pin.style.left=canvas.clientWidth*.5+h*x+'px'
      pin.style.top=h*(50+y)+'px'
    }
    plane.hidden=points?points.length>=2:!state.visible
    plane.style.opacity=points?1:state.opacity/100
    Object.assign(clip.style,{
      width:aspect()*height+'px',height:height+'px',
      left:canvas.clientWidth*.5+h*v.x+'px',top:h*(50+v.y)+'px',
      transform:'translate(-50%,-50%) rotate('+v.angle+'deg)'
    })
    clip.dataset.part=state.part
  }

  // Only an explicit landmark pick takes pointer input. No changes to the
  // camera, orbit state, brush bindings or the WebGL canvas are needed.
  function key(e){
    if(e.key==='Escape'){e.preventDefault();e.stopPropagation();align(null)}
  }
  function align(marks){
    points=marks
    if(!points){
      target.remove()
      document.removeEventListener('keydown',key,true)
    }else{
      canvas.parentElement.append(target)
      document.addEventListener('keydown',key,true)
      prompt.textContent='Photo · Pick the first point'
      pin.hidden=true
    }
    refresh()
  }
  target.onclick=e=>{
    if(!points)return
    const r=target.getBoundingClientRect(),h=r.height/100
    const point={x:(e.clientX-r.left-r.width*.5)/h,y:(e.clientY-r.top)/h-50}
    const n=points.length
    if(n<2){
      const v=view(),x=point.x-v.x,y=point.y-v.y,a=v.angle*Math.PI/180
      if(Math.abs(x*Math.cos(a)+y*Math.sin(a))>v.size*aspect()*.5||
        Math.abs(y*Math.cos(a)-x*Math.sin(a))>v.size*.5){
        prompt.textContent='Pick a point inside the photo'
        return
      }
    }
    if(n%2&&h*Math.hypot(point.x-points[n-1].x,point.y-points[n-1].y)<8){
      prompt.textContent='Choose the second point farther away'
      return
    }
    points.push(point)
    if(n===3){
      const next=alignPhoto(view(),points)
      if(next){state.placements[state.part]=next;showPhoto()}
      else ctx.notify('Those points are too far apart in scale. Try aligning again.',true)
      align(null)
      return
    }
    pin.hidden=n===1
    prompt.textContent=['Photo · Pick the second point','Model · Match the first point','Model · Match the second point'][n]
    place()
  }

  const open=button('Open photo',async()=>{
    const request=loading=new AbortController()
    refresh()
    try{
      const file=await readFile('image/png,image/jpeg,image/webp')
      if(!file||request.signal.aborted)return
      const image=await photo(file,request.signal)
      if(request.signal.aborted)return
      Object.assign(state,{image,part:'whole',placements:{},visible:true,opacity:50})
      state.placements.whole=fit()
    }catch(e){if(!request.signal.aborted)ctx.error(e)}
    finally{
      if(loading===request){loading=null;refresh()}
    }
  },'Image','secondary')
  const remove=tool('Trash2','Remove photo',()=>{
    loading?.abort();loading=null
    state.image=null
    state.placements={}
    refresh()
  })
  const toggle=e=>{
    e.preventDefault()
    if(state.visible)state.visible=false
    else showPhoto()
    refresh()
  }
  const hide=tool('Eye','Hide photo overlay',toggle)
  const show=tool('EyeOff','Show photo overlay',toggle)
  const parts=choose('Photo area',[['whole','Whole'],['left','Left half'],['right','Right half']],state.part,part=>{
    state.part=part
    state.placements[part]??=fit()
    showPhoto()
    refresh()
  })
  const mark=button('Align points',()=>align([]),'ScanLine','secondary')
  const cancel=button('Cancel alignment',()=>align(null),'X','secondary fill')
  const reset=button('Reset',()=>{state.placements[state.part]=fit();showPhoto();refresh()},'RotateCcw','secondary')
  const fields=[],bindings={watch(fn){fields.push(fn);fn()}}
  function field(label,key,step=1){
    const [min,max]=bounds[key]??[0,100],source=()=>key==='opacity'?state:view()
    return slider(bindings,{label,min,max,step,unit:key==='angle'?'°':'%',unitsPerPixel:step===1?1:.2},
      ()=>source()[key],value=>{source()[key]=value;state.visible=true;place();visibility()},{aria:'Photo '+label.toLowerCase()})
  }
  const controls=div('stack',parts,field('Opacity','opacity'),div('groom-row',mark,reset),
    info('Pick two points on the photo, then match them on the model. Esc cancels.'),
    field('Size','size',.1),field('Horizontal','x',.1),field('Vertical','y',.1),field('Rotation','angle',.1))
  const actions=div('groom-row hair-reference-actions',open,remove)
  const views=div('hair-reference-views')
  function slot(name){
    const label=name.toLowerCase()
    function save(){
      const {image,part,opacity,visible}=state
      state.slots[name]={camera:saveReferenceView(ctx),image,part,opacity,visible,placement:image&&{...view()}}
      refresh()
    }
    function recall(){
      const saved=state.slots[name]
      const scale=restoreReferenceView(ctx,saved.camera)
      const {image,part,opacity,visible,placement}=saved
      if(state.image!==image)state.placements={}
      Object.assign(state,{image,part,opacity,visible})
      if(image)state.placements[part]={size:placement.size*scale,x:placement.x*scale,
        y:placement.y*scale,angle:placement.angle}
      refresh()
    }
    const store=button('Save '+label,save,'Camera','secondary')
    const load=button(name,recall,'','secondary','Recall '+label+' camera and overlay')
    const replace=tool('RefreshCw','Update '+label+' view',save)
    const clear=tool('X','Clear '+label+' view',()=>{delete state.slots[name];refresh()})
    views.append(div('hair-reference-view',store,load,replace,clear))
    return ()=>{
      store.hidden=!!state.slots[name]
      load.hidden=replace.hidden=clear.hidden=!store.hidden
      store.disabled=load.disabled=replace.disabled=clear.disabled=!!loading
    }
  }
  const slots=[slot('Front'),slot('Profile')]
  const note=info('Save the current camera and overlay for each view. Photos and view slots stay in this session.')
  const box=section(ctx,'Photo overlay',[actions,views,controls,cancel,note],false,div('hair-reference-visibility',hide,show))
  box.addEventListener('toggle',()=>{if(!box.open&&points)align(null)})
  area.append(box)
  const resize=new ResizeObserver(place)
  function visibility(){
    hide.hidden=!state.image||!state.visible||!!points
    show.hidden=!state.image||state.visible||!!points
  }
  function refresh(){
    if(disposed)return
    visibility()
    actions.hidden=views.hidden=!!points
    slots.forEach(update=>update())
    cancel.hidden=!points
    mark.disabled=open.disabled=!!loading
    open.querySelector('span').textContent=state.image?'Replace photo':'Open photo'
    remove.hidden=!state.image
    controls.hidden=!state.image||!!points
    for(const b of parts.children)pressed(b,b.dataset.id===state.part)
    if(!state.image){
      resize.disconnect()
      clip.replaceChildren()
      plane.remove()
      return
    }
    if(clip.firstChild!==state.image)clip.replaceChildren(state.image)
    if(!plane.parentElement){canvas.after(plane);resize.observe(canvas)}
    fields.forEach(fn=>fn())
    place()
  }
  refresh()
  return ()=>{
    disposed=true;points=null
    loading?.abort();loading=null
    resize.disconnect()
    document.removeEventListener('keydown',key,true)
    target.remove();plane.remove()
    clip.replaceChildren()
  }
}
