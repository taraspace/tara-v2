import {Vector2} from 'three'
import {writeJoint} from '../app/pose-gizmo.js'
import {poseLabels} from '../app/models.js'
import {photo} from '../app/photo.js'
import {pickFaceVertex} from '../app/face-brush.js'
import {applyFaceRelax,createFaceRelax} from '../app/face-relax.js'
import {measureExtremity} from '../extremities/measure.js'
import {measurementReport} from '../app/measurement-report.js'
import {controlCatalog,listControls,setControls} from './controls-catalog.js'
import {readPreview,setPreview} from './preview.js'
import {CommandError} from './errors.js'

// A brush point uses the very same projection and framing as its PNG.
// Run the callback synchronously so no intermediate view is exposed.
export function captureViews(ctx,{width,height,angle,focus,side},visit){
  const {stage,view}=ctx,{camera,renderer}=stage
  if(ctx.dom?.references?.active)throw new CommandError('Exit the reference board before capturing the character.')
  const current=angle==='current',spin=view.spin,aspect=camera.aspect
  if(current&&(spin||ctx.motion?.active))
    throw new CommandError('Pause motion and turntable before capturing the current camera.')
  const saved=current?null:view.save()
  const before=renderer.getSize(new Vector2()),ratio=renderer.getPixelRatio()
  try{
    const angles=angle==='triptych'?['front','threeQuarter','left']:[angle]
    const tile=Math.floor(width/angles.length)
    renderer.setDrawingBufferSize(tile,height,1)
    camera.aspect=tile/height
    camera.updateProjectionMatrix()
    for(const [i,direction] of angles.entries()){
      if(!current)view.focus(focus,direction==='45'?'front':direction,false,side)
      if(direction==='45'){
        camera.position.sub(stage.orbit.target).applyAxisAngle(camera.up,Math.PI/4).add(stage.orbit.target)
        stage.orbit.update()
      }
      camera.updateMatrixWorld()
      visit(i,angles.length)
    }
  }finally{
    renderer.setDrawingBufferSize(before.x,before.y,ratio)
    camera.aspect=aspect
    camera.updateProjectionMatrix()
    if(current)stage.render()
    else{
      view.restore(saved)
      if(spin)view.turntable()
    }
  }
}

export async function checkGarmentMotion(ctx,{version,angle},guard,progress){
  // Only garment commands need the wardrobe's private material tables.
  const {versionOf}=await import('./outfit.js')
  guard()
  const {s,origin,model,motion}=ctx
  const items=s.wardrobe?.items.filter(item=>item.visible&&item.pattern)??[]
  if(s.engine!=='epic'||s.look.clothing===false||!items.length)throw new CommandError('Show a sewn garment before testing motion.')
  if(ctx.clothing.pattern||ctx.footLift?.active||ctx.dom.references.active||motion.active||motion.dynamic||
    motion.loading||motion.baking||!['Body','Clothing'].includes(ctx.tab))
    throw new CommandError('Stop playback, leave Pattern and References, then open Body or Clothing.')
  const valid=()=>{
    guard()
    if(s!==ctx.s||origin!==ctx.origin||model!==ctx.model)throw new CommandError('The character changed. Check the current fit again.')
  }
  const check=()=>{
    valid()
    if(versionOf(ctx)!==version)throw new CommandError('Outfit changed. Read humanoit_list_outfit again.')
  }
  check()
  const layers=items.map(({id,pattern})=>{
    const edges=pattern.panels.flatMap(panel=>panel.points)
    return {id,edges:edges.length,pinnedEdges:edges.filter(p=>p.pin).length,pointPins:pattern.pins.length}
  })
  const times=[0,1.4,3.6],width=512,height=832
  const canvas=document.createElement('canvas')
  canvas.width=times.length*width
  canvas.height=height
  const g=canvas.getContext('2d')
  progress('Checking the assembled outfit in Dynamic…')
  const result=await motion.reviewGarments(times,valid,i=>{
    check()
    captureViews(ctx,{width,height,angle,focus:'full',side:'both'},()=>g.drawImage(photo(ctx),i*width,0,width,height))
  })
  if(!result?.backend)throw new CommandError('Dynamic review interrupted or unavailable. Check the editor and local garment solver.')
  check()
  return {...result,version,times,angle,layers,image:{mimeType:'image/png',data:canvas.toDataURL('image/png').split(',')[1]}}
}

export function projectionKey(camera,width,height){
  const values=[...camera.matrixWorld.elements,...camera.projectionMatrix.elements]
  return [width,height,...values.map(v=>Number(v.toPrecision(10)))].join(',')
}

export function capture(ctx,args,verify){
  const {width,height}=args
  let canvas,cameraKey
  captureViews(ctx,args,(i,n)=>{
    const frame=photo(ctx)
    verify?.(frame)
    if(args.angle==='current'){
      // The stage updates orthographic extents during rendering.
      cameraKey=projectionKey(ctx.stage.camera,width,height)
    }
    if(n===1)canvas=frame
    else{
      if(!canvas){
        canvas=document.createElement('canvas')
        canvas.width=width
        canvas.height=height
      }
      const x=Math.round(i*width/n)
      const end=Math.round((i+1)*width/n)
      canvas.getContext('2d').drawImage(frame,x,0,end-x,height)
    }
  })
  const data=canvas.toDataURL('image/png').split(',')[1]
  if(!data)throw new CommandError('PNG capture failed. Try a smaller size.')
  return {...args,...(cameraKey&&{cameraKey}),image:{mimeType:'image/png',data}}
}

// Share the Measure panel's neutral sections without exposing attachments,
// vertex indices or the cached geometry to the client.
function extremityReport({s,body,model},{area,side}){
  if(s.engine!=='epic'||!model?.restPositions||!model.restJoints||!model.restRotations)
    throw new CommandError('Hand and foot measurements require a loaded MetaHuman body.')
  const report=measureExtremity(body,model,area==='hands'?'Hands':'Feet',side)
  return {
    area,side,space:'rest',unit:'mm',
    overall:report.overall.map(({id,label,mm,control})=>({
      id,label,mm,controlId:control?'digits.'+side+'.'+control.id:null
    })),
    digits:report.rows.map(({id,label,segments,metrics,pipToShaft})=>({
      id,label,segmentsMm:segments,lengthMm:metrics.Length.mm,widthMm:metrics.Width.mm,depthMm:metrics.Depth.mm,
      pipWidthMm:metrics.PipWidth?.mm??null,midShaftWidthMm:metrics.MidShaftWidth?.mm??null,pipToShaft:pipToShaft??null
    }))
  }
}

function checkFace(ctx){
  if(ctx.s.engine!=='epic'||!ctx.body?.head||!ctx.model?.head)throw new CommandError('Choose a character with a fitted face.')
  if(ctx.s.rig)throw new CommandError('Remove the animation rig before smoothing the face.')
  if(ctx.motion?.active)throw new CommandError('Stop motion playback before smoothing the face.')
  if(ctx.dom?.references?.active||ctx.fullImage)throw new CommandError('Return to the character view before smoothing the face.')
}

async function smoothFace(ctx,args,guard){
  const {point,expectedVertex,radiusMm:radius,strength,mirror,mode,passes,preview}=args
  let {vertex}=args
  checkFace(ctx)
  if(point){
    await ctx.body.head.enablePicking()
    guard()
    checkFace(ctx)
    captureViews(ctx,point,()=>{
      vertex=pickFaceVertex(ctx,{x:point.x*2-1,y:1-point.y*2})
    })
    if(vertex==null)throw new CommandError('Choose a visible point on exposed skin in a head, mouth or eyes capture.')
    if(expectedVertex!==undefined&&vertex!==expectedVertex)
      throw new CommandError('The point no longer picks the expected vertex. Capture and preview the face again.')
  }
  const stroke=createFaceRelax(ctx,{radius,strength,mirror,mode:mode==='restore'?'Restore':'Smooth'})
  if(!stroke.canDab(vertex))throw new CommandError('Choose an editable face vertex away from protected areas.')
  const result=stroke.dab(vertex,passes)
  const report={vertex,count:result?.count??0,peakMm:result?.peakMm??0,applied:false}
  if(preview||!result)return report

  guard()
  const state=ctx.s,before=state.head.localSmoothing
  ctx.edit(s=>applyFaceRelax(s,result),'commit',{panel:true})
  if(ctx.s!==state||state.head.localSmoothing===before)
    throw new CommandError('The editor rejected this brush edit. Check the face and active constraints.')
  return {...report,applied:true}
}

// Mirror the Pose panel: sitting is a saved-project pose, not a live choice.
function poseEntries(ctx){
  const poses=ctx.body?.poses
  if(!poses)throw new CommandError('Body poses are unavailable for this character.')
  return Object.entries(poses).filter(([id])=>id!=='sitting')
}

function listPoses(ctx){
  const poses=poseEntries(ctx),current=ctx.s.pose
  return {pose:current,label:ctx.body.poses[current]??current,poses:poses.map(([id,label])=>({id,label}))}
}

function poseJointList(ctx){
  const labels=new Map(poseLabels(ctx.s.engine))
  const angles=ctx.s.angles??{}
  return {
    pose:ctx.s.pose,mirror:ctx.poseMirror===true,
    joints:(ctx.body?.jointNames??[]).map(id=>({
      id,label:labels.get(id)??id.replaceAll('_',' '),
      angles:Array.from(angles[id]??[0,0,0],v=>Number.isFinite(v)?v:0)
    }))
  }
}

function setPoseJoints(ctx,{changes,mirror}){
  const names=new Set(ctx.body?.jointNames??[])
  const before=ctx.s.angles??{}
  for(const {joint,angles,expected} of changes){
    if(!names.has(joint))throw new CommandError('Unknown pose joint: '+joint)
    if(expected&&JSON.stringify(Array.from(before[joint]??[0,0,0]))!==JSON.stringify(expected))
      throw new CommandError('Joint angles changed: '+joint+'. Read humanoit_list_pose_joints again.')
  }
  const state=ctx.s
  ctx.edit(s=>{
    for(const {joint,angles} of changes)writeJoint(ctx,s,joint,'angles',Array.from(angles),mirror)
  },'commit',{panel:true})
  if(ctx.s!==state)throw new CommandError('The editor rejected the pose edit. Inspect before retrying.')
  return {applied:changes.map(({joint})=>({joint,angles:Array.from(ctx.s.angles?.[joint]??[0,0,0])})),pose:ctx.s.pose}
}

function setPose(ctx,{id,expected}){
  const poses=ctx.body?.poses
  if(!poses||!Object.hasOwn(poses,id)||id==='sitting')throw new CommandError('Unknown pose. Read humanoit_list_poses again.')
  if(expected!==undefined&&ctx.s.pose!==expected)throw new CommandError('Pose changed. Read humanoit_list_poses again.')
  if(ctx.s.pose!==id){
    ctx.setPose(id)
    if(ctx.s.pose!==id)throw new CommandError('The editor rejected this pose.')
  }
  return {pose:id,label:poses[id]}
}

export function run(ctx,name,args,{signal,progress,guard=()=>signal.throwIfAborted()}){
  signal.throwIfAborted()
  switch(name){
    case 'humanoit_get_preview':return readPreview(ctx)
    case 'humanoit_set_preview':return setPreview(ctx,args)
    case 'humanoit_list_controls':return listControls(controlCatalog(ctx),args)
    case 'humanoit_set_controls':
      progress('Updating character…')
      return setControls(ctx,args.changes)
    case 'humanoit_list_poses':return listPoses(ctx)
    case 'humanoit_list_pose_joints':return poseJointList(ctx)
    case 'humanoit_set_pose_joints':
      progress('Editing pose joints.')
      return setPoseJoints(ctx,args)
    case 'humanoit_set_pose':
      progress('Setting pose.')
      return setPose(ctx,args)
    case 'humanoit_measurements':return measurementReport(ctx)
    case 'humanoit_measure_extremity':return extremityReport(ctx,args)
    case 'humanoit_smooth_face':
      progress(args.preview?'Previewing face brush…':'Applying face brush…')
      return smoothFace(ctx,args,guard)
    case 'humanoit_check_garment_motion':
      if(args.wizard)return import('../wizard/controller.js').then(({wizardCommand})=>
        wizardCommand(name,args,signal,ctx,{signal,progress,guard}))
      return checkGarmentMotion(ctx,args,guard,progress)
    case 'humanoit_capture':
      progress('Rendering viewport…')
      return capture(ctx,args)
    default:throw new CommandError('Unknown control operation.')
  }
}
