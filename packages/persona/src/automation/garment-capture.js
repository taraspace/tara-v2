import {Vector3} from 'three'
import {photo} from '../app/photo.js'
import {readyGarmentMaps} from '../clothing/shader.js'
import {captureViews,projectionKey} from './controls.js'
import {CommandError} from './errors.js'
import {versionOf} from './outfit.js'
import {maxEncoded} from './wizard-protocol.js'

// Use the same full-body gate as captureBranch. Project posed joints into
// that view first, then render a smaller frustum, never enlarge its pixels.
const gate={focus:'full',side:'both',width:1024,height:1152}
function areaCrop({camera,model,figure},{area,side}){
  const suffix=side==='left'?'_l':'_r'
  const [joint,height]={
    shoulder:['upperarm'+suffix,.145],cuff:['hand'+suffix,.125],
    wrap:['spine_04',.24],hip:['thigh'+suffix,.19]
  }[area]
  const i=figure.body.jointNames.indexOf(joint)
  if(i<0)throw new CommandError('Could not locate the requested joint. Supply a crop with roi.')
  const p=new Vector3().fromArray(model.joints,3*i).applyMatrix4(figure.group.matrixWorld).project(camera)
  const width=height*gate.height/gate.width
  const center=(n,span)=>Math.max(0,Math.min(1-span,n-span/2))
  return {x:center((1+p.x)/2,width),y:center((1-p.y)/2,height),width,height}
}

// Aim the directional key relative to the camera, including in profile.
// Preserve the exposure and illuminate both sweeps with identical power.
// A user's close spot may be aimed somewhere else entirely.
function graze({camera,renderer,light},sign,draw){
  const {key,activeKey}=light
  const position=key.position.clone(),visible=key.visible,intensity=key.intensity,active=activeKey.visible
  const others=[light.hemi,light.activeFill,light.edge,light.back,...light.points]
  const gains=others.map(l=>l.intensity)
  try{
    activeKey.visible=false
    key.visible=true
    key.position.set(sign,.18,.20).applyQuaternion(camera.quaternion)
      .setLength(position.distanceTo(key.target.position)).add(key.target.position)
    key.intensity=Math.max(3.5,intensity)
    others.forEach(l=>l.intensity*=.3)
    renderer.shadowMap.needsUpdate=true
    return draw()
  }finally{
    others.forEach((l,i)=>l.intensity=gains[i])
    key.position.copy(position)
    key.intensity=intensity
    key.visible=visible
    activeKey.visible=active
    renderer.shadowMap.needsUpdate=true
  }
}

// Check direct contribution to this exact tile. A visible flag or a
// projected bounding box can still be entirely behind another layer.
export function contributes(ctx,layer,frame){
  if(!layer.visible)return false
  try{
    layer.visible=false
    const without=photo(ctx)
    const pixels=canvas=>canvas.getContext('2d').getImageData(0,0,frame.width,frame.height).data
    const a=pixels(frame),b=pixels(without)
    let changed=0
    for(let i=0;i<a.length;i+=4){
      if(Math.abs(a[i]-b[i])+Math.abs(a[i+1]-b[i+1])+Math.abs(a[i+2]-b[i+2])>6&&++changed>=64)return true
    }
    return false
  }finally{layer.visible=true}
}

function renderDetail(ctx,args,layer){
  const {stage}=ctx,{camera,renderer}=stage
  const {id,version,angle,lighting,size,expectedCameraKey}=args
  let result
  captureViews(ctx,{...gate,angle},()=>{
    if(angle==='current'&&camera.isOrthographicCamera)stage.render({studioOnly:true})
    const roi=args.roi??areaCrop(stage,args)
    const w=gate.width*roi.width,h=gate.height*roi.height
    const scale=size/Math.max(w,h)
    const width=Math.round(w*scale),height=Math.round(h*scale)
    const view=camera.view
    try{
      camera.view=null
      camera.setViewOffset(gate.width,gate.height,roi.x*gate.width,roi.y*gate.height,w,h)
      renderer.setDrawingBufferSize(width,height,1)
      const frames=[]
      const draw=()=>{
        const frame=photo(ctx)
        if(!frames.length&&!contributes(ctx,layer,frame))
          throw new CommandError('The selected garment is not discernible in this crop. Check the layer, occlusion and framing.')
        return frame
      }
      if(lighting!=='grazing')frames.push(draw())
      if(lighting!=='current')frames.push(graze(stage,-1,draw))
      if(lighting==='sweep')frames.push(graze(stage,1,draw))
      const cameraKey=projectionKey(camera,width,height)
      if(expectedCameraKey&&cameraKey!==expectedCameraKey)
        throw new CommandError('Camera changed. Check the full view and crop again.')
      result={id,version,angle,lighting,roi,width,height,cameraKey,frames}
    }finally{
      camera.view=view
      camera.updateProjectionMatrix()
    }
  })
  return result
}

function compose(frames,{width,height,roi,lighting,angle},reference,referenceRoi=roi){
  if(!reference&&frames.length===1)return frames[0]
  const columns=reference?2:3,bar=38
  const canvas=document.createElement('canvas')
  canvas.width=columns*width
  canvas.height=Math.ceil((frames.length+Number(!!reference))/columns)*(height+bar)
  const g=canvas.getContext('2d',{alpha:false})
  g.fillStyle='#1b1e22'
  g.fillRect(0,0,canvas.width,canvas.height)
  g.fillStyle='#eff1f3'
  g.textAlign='center'
  g.font='600 18px system-ui, sans-serif'
  g.imageSmoothingQuality='high'
  if(reference){
    const r=referenceRoi,w=r.width*reference.width,h=r.height*reference.height
    const scale=Math.min(width/w,height/h)
    g.fillText(angle==='left'?'Approved left profile':'Approved front',width/2,26,width)
    g.drawImage(reference,r.x*reference.width,r.y*reference.height,w,h,
      (width-w*scale)/2,bar+(height-h*scale)/2,w*scale,h*scale)
  }
  for(const [i,frame] of frames.entries()){
    const index=i+Number(!!reference),x=index%columns*width,y=Math.floor(index/columns)*(height+bar)
    const label=lighting==='sweep'?['Current light','Grazing left','Grazing right'][i]:'Fitted result'
    g.fillText(label,x+width/2,y+26,width)
    g.drawImage(frame,x,y+bar)
  }
  return canvas
}

export async function captureGarmentDetail(ctx,args,{signal,guard,progress},referenceFile){
  const {id,version,wizard}=args
  const {origin,s,model,stage}=ctx,edit=ctx.undo?.at(-1)
  function check(){
    signal.throwIfAborted()
    guard()
    if(ctx.origin!==origin||ctx.s!==s||ctx.model!==model||ctx.stage!==stage||ctx.undo?.at(-1)!==edit||
      !stage?.model||versionOf(ctx)!==version)
      throw new CommandError('Character or outfit changed. Read humanoit_list_outfit again.')
    if(!s.wardrobe?.items.some(item=>item.id===id&&item.visible)||s.look.clothing===false)
      throw new CommandError('Choose a visible worn layer from humanoit_list_outfit.')
    if(ctx.view.spin||ctx.motion?.active||ctx.motion?.dynamic||ctx.motion?.loading||ctx.motion?.baking||
      ctx.footLift?.active||ctx.clothing?.pattern||
      ctx.dom?.references?.active||stage.cropGate||stage.reference)
      throw new CommandError('Stop playback and spin. Leave Pattern, References, comparison and custom camera gates.')
    if(ctx.clothing?.overlay&&ctx.clothing.overlay!=='none'||['rig','clay','wire'].includes(stage.pipeline?.id))
      throw new CommandError('Use Full shading and disable diagnostic overlays first.')
  }
  check()
  if(wizard&&!referenceFile)throw new CommandError('Missing approved dressed view.')
  progress('Preparing garment detail…')
  try{
    await Promise.all([stage.figure.surface.library.ready(),readyGarmentMaps(stage.figure.group)])
  }catch{
    check()
    throw new CommandError('Check skin and garment maps before capturing a detail.')
  }
  check()
  const reference=referenceFile?await createImageBitmap(referenceFile):null
  try{
    check()
    const layer=stage.figure.group.children.find(g=>g.visible&&g.userData.ultrahumanGarment?.id===id)
    if(!layer)throw new CommandError('Wait for the worn layer to finish fitting.')
    const {frames,...result}=renderDetail(ctx,args,layer)
    check()
    const canvas=compose(frames,result,reference,wizard?.referenceRoi)
    const data=canvas.toDataURL('image/png').split(',')[1]
    if(!data||data.length>(wizard?maxEncoded:24*1024*1024-4096))
      throw new CommandError('Detail PNG too large. Try a smaller size.')
    return {...result,image:{mimeType:'image/png',data}}
  }finally{reference?.close()}
}

export async function run(ctx,name,args,options){
  if(args.wizard){
    const {wizardCommand}=await import('../wizard/controller.js')
    options.guard()
    return wizardCommand(name,args,options.signal,ctx,options)
  }
  return captureGarmentDetail(ctx,args,options)
}
