import {isRigged} from '../rig/modes.js'
import {digitControls} from '../extremities/controls.js'

// Registration lives in model metres, with (0, 0) on the centre of the
// floor. Changing the character's height must not stretch the reference.
export const angles=['Front','Side','Back']
export const faceAngles=['Front','Left','Right']
export const slot=(angle,face=false)=>(face?'faceReference':'reference')+angle
export const referenceSlots=[...angles.map(a=>slot(a)),...faceAngles.map(a=>slot(a,true))]
// Older fitted sheets carry their own camera or alternate gesture. Use
// that evidence to recognize them, independently of viewport lighting.
export function drawingReferences({look,attachments}){
  return look.drawingFit??(look.calibrateDrawings!=null||angles.some(angle=>{
    const ref=attachments?.[slot(angle)]
    return !!(ref?.camera?.animeFit||ref?.armPose)
  }))
}
// The drawing solver only fits these two scopes. All other Auto Align
// choices require photo landmarks, even on the Hands, Feet and Pose tabs.
export const drawingScopes=[['both','Body + pose'],['body','Body only']]
export function drawingBoard(state,face,fixed){
  return !face&&!fixed&&state.engine==='epic'&&!isRigged(state)&&drawingReferences(state)
}
// Face image origins are relative to the head joint, in metres. The centre
// stays put as the user adjusts the jaw, lips and other facial features.
export const faceFrame=.3
// Five pixels per tenth of a degree, or per hundredth with Shift.
export const photoRotation={min:-180,max:180,step:.01,unitsPerPixel:.02}
export const facePlacement=()=>({height:faceFrame,x:0,y:0,rotation:0,flip:false})
export function registerFace(eye,chin,targetEye,targetChin){
  // Image coordinates are relative to the image centre in units of height,
  // positive down. Target coordinates use metres and positive up.
  const height=(targetEye.y-targetChin.y)/(chin.y-eye.y)
  if(!Number.isFinite(height)||height<.01||height>100||chin.y-eye.y<.01)
    throw Error('Mark the chin below the eye line.')
  const x=targetEye.x-eye.x*height,y=targetEye.y+eye.y*height
  if(![x,y].every(n=>Number.isFinite(n)&&Math.abs(n)<=100))throw Error('Crop the photo closer to the face.')
  return {height,x,y,rotation:0}
}
const handPose=new Map(digitControls.filter(c=>c.area==='Hands'&&c.kind==='pose').map(c=>[c.id,c]))
const record=x=>x&&typeof x==='object'&&!Array.isArray(x)
// The profile may show a different arm gesture on the same character.
// Keep morphology, translations, leg joints and per-side settings out.
function validateArmPose(pose){
  if(!record(pose)||!record(pose.angles)||!record(pose.digits)||
    Object.keys(pose).some(k=>k!=='angles'&&k!=='digits'))throw Error('Invalid reference arm pose')
  for(const [key,v] of Object.entries(pose.angles)){
    if(!/^(upperarm|lowerarm|hand)_[lr]$/.test(key)||!Array.isArray(v)||v.length!==3||
      !v.every(n=>Number.isFinite(n)&&Math.abs(n)<=360))throw Error('Invalid reference arm joint')
  }
  for(const [key,v] of Object.entries(pose.digits)){
    const c=handPose.get(key)
    if(!c||!Number.isFinite(v)||v<c.min||v>c.max)throw Error('Invalid reference hand control')
  }
}
export function validateReference(item,key){
  if(typeof item.name!=='string'||!Number.isFinite(item.height)||item.height<.01||item.height>100||
    ![item.x,item.y].every(v=>Number.isFinite(v)&&Math.abs(v)<=100)||typeof item.flip!=='boolean')
    throw Error('Invalid reference image alignment')
  if(item.rotation!==undefined&&(!Number.isFinite(item.rotation)||Math.abs(item.rotation)>180))
    throw Error('Invalid reference rotation')
  if(item.armPose!==undefined){
    if(key&&key!=='referenceSide')throw Error('Only a side drawing can store a separate arm pose')
    validateArmPose(item.armPose)
  }
  if(item.camera!==undefined){
    const c=item.camera
    if(typeof c?.ortho!=='boolean'||Object.entries(cameraLimits).some(([key,[min,max]])=>
      !Number.isFinite(c[key])||c[key]<min||c[key]>max))throw Error('Invalid reference camera')
  }
}

export function registration(crown,feet,bodyHeight){
  // Input points are measured in image heights from its top centre.
  const height=bodyHeight/(feet.y-crown.y)
  if(!Number.isFinite(height)||height<=0||height>100||Math.abs(feet.x*height)>100)throw Error('Mark the feet below the top of the head.')
  return {height,x:-feet.x*height,y:(feet.y-1)*height}
}

export const cameraDefaults={ortho:true,focal:68,size:100,yaw:0,pitch:0,roll:0,x:0,y:0}
export const cameraLimits={focal:[12,250],size:[25,300],yaw:[-90,90],pitch:[-80,80],roll:[-90,90],x:[-10,10],y:[-10,10],frame:[.05,100],pivot:[0,5]}
