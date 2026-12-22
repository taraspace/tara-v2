import {OrthographicCamera,PerspectiveCamera,MathUtils} from 'three'
import {standardLens} from '../studio/optics.js'
import {cameraDefaults,cameraLimits} from './reference-data.js'
import {attr,button,choose,clamp,div,h,pressed,span,tool} from './ui.js'
import {stepper} from './nixie/stepper.js'

const azimuth={Front:0,Side:90,Back:180,Left:90,Right:-90}
// A face camera pivots at the local origin and needs closer focus than a full body.
const distance=c=>Math.max(c.pivot===0 ? .18 : 1,c.frame*c.focal/standardLens.defaults[3]*100/c.size)
export function cameraForReference(){
  const orthographic=new OrthographicCamera(-1,1,1,-1,.01,25)
  const perspective=new PerspectiveCamera(40,1,.01,150)
  // Calibrate the lens against the width of the source image, not the
  // viewport. Inspection pan and zoom only change the displayed crop.
  return (angle,settings,w,h,unit,cx,floor)=>{
    const c=settings||cameraDefaults
    const camera=c.ortho?orthographic:perspective
    const pivot=c.pivot??0,scale=unit*c.size/100
    const distanceToPivot=c.ortho?5:distance(c)
    const centerX=cx+c.x*unit,centerY=floor-(pivot+c.y)*unit
    if(c.ortho){
      camera.left=-centerX/scale;camera.right=(w-centerX)/scale
      camera.top=centerY/scale;camera.bottom=(centerY-h)/scale
    }else{
      camera.far=distanceToPivot+10
      camera.fov=MathUtils.radToDeg(2*Math.atan(h/(2*scale*distanceToPivot)))
      camera.setViewOffset(w,h,w/2-centerX,h/2-centerY,w,h)
    }
    camera.position.setFromSphericalCoords(distanceToPivot,MathUtils.degToRad(90-c.pitch),MathUtils.degToRad(azimuth[angle]+c.yaw))
    camera.position.y+=pivot
    camera.lookAt(0,pivot,0)
    camera.rotateZ(MathUtils.degToRad(c.roll))
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld()
    return camera
  }
}

export function cameraMatch(read,write,done){
  const update=(key,value,phase)=>{
    const [lo,hi]=cameraLimits[key]
    write({[key]:clamp(value,lo,hi)},phase)
  }
  const projection=choose('Comparison projection',['Ortho','Perspective'],'Ortho',v=>write({ortho:v==='Ortho'}))
  const info=span('ref-distance')
  const reset=tool('RotateCcw','Reset reference camera',()=>write(null))
  const row=div('ref-camera-row',projection,info,reset,button('Done',done,'Check','primary small'))
  const fields=div('ref-fields')
  const refresh=[]
  function field(key,name,unit,step){
    const [min,max]=cameraLimits[key],label='Camera '+name.toLowerCase()
    const track=attr(h('input','track'),{type:'range',min,max,step,'aria-label':label})
    const value=attr(h('input'),{type:'number',min,max,step,'aria-label':label+' value'})
    const box=stepper(track,value,span('u',unit),label,d=>update(key,+track.value+d*step))
    const group=div('ref-field',span('',name),box)
    fields.append(group)
    track.oninput=()=>update(key,+track.value,'drag')
    track.onchange=()=>update(key,+track.value)
    value.onchange=()=>{
      if(value.value===''){value.value=read()[key];return}
      update(key,+value.value)
      value.value=read()[key]
    }
    value.onkeydown=e=>{
      if(e.key==='Enter')value.blur()
      if(e.key==='Escape'){e.stopPropagation();value.value=read()[key];value.blur()}
    }
    refresh.push(c=>{
      group.hidden=key==='focal'&&c.ortho
      const v=+c[key].toFixed(1)
      track.value=v
      if(document.activeElement!==value)value.value=v
      box.style.setProperty('--amount',100*(v-min)/(max-min)+'%')
    })
  }
  field('focal','Lens','mm',.5)
  field('size','Size','%',.1)
  field('yaw','Yaw','°',.1)
  field('pitch','Pitch','°',.1)
  field('roll','Roll','°',.1)
  const panel=div('ref-camera',row,fields)
  function sync(show){
    panel.hidden=!show
    if(!show)return
    const c=read()
    for(const b of projection.children)pressed(b,b.dataset.id===(c.ortho?'Ortho':'Perspective'))
    info.textContent=c.ortho?'Parallel projection':'Super 35 · '+distance(c).toFixed(2)+' m'
    info.title='Lens changes camera distance to hold the model size. Size adjusts the framing.'
    for(const fn of refresh)fn(c)
  }
  return {panel,sync}
}
