import {modelBytes} from '../package-install.js'
import {FaceLandmarker,PoseLandmarker} from '@mediapipe/tasks-vision'
import wasmLoaderPath from '@mediapipe/tasks-vision/vision_wasm_internal.js?url'
import wasmBinaryPath from '@mediapipe/tasks-vision/vision_wasm_internal.wasm?url'

const models=new Map()
function detector(face){
  if(!models.has(face)){
    const name=face?'face':'pose'
    const type=face?FaceLandmarker:PoseLandmarker
    const options=face?{numFaces:2,minFaceDetectionConfidence:.35,minFacePresenceConfidence:.4}:
      {numPoses:2,minPoseDetectionConfidence:.42,minPosePresenceConfidence:.45,outputSegmentationMasks:true}
    models.set(face,modelBytes(name).then(modelAssetBuffer=>type.createFromOptions({wasmLoaderPath,wasmBinaryPath},{
      baseOptions:{modelAssetBuffer,delegate:'CPU'},runningMode:'IMAGE',...options
    })).catch(e=>{models.delete(face);throw e}))
  }
  return models.get(face)
}

// Detect on the same handedness the artist sees. Coordinates stay in image
// heights about the centre, y upwards, independent of preview pan and zoom.
export async function detect(image,face,flip=false,retry=false){
  await image.decode?.()
  const widthPx=image.naturalWidth||image.width,heightPx=image.naturalHeight||image.height
  const canvas=document.createElement('canvas')
  const scale=Math.min(1,1280/Math.max(widthPx,heightPx))
  // CPU mask readback requires rows aligned to four pixels.
  const w=canvas.width=4*Math.ceil(scale*widthPx/4)
  const h=canvas.height=Math.max(1,Math.round(scale*heightPx))
  const g=canvas.getContext('2d')
  if(flip!==retry)g.setTransform(-1,0,0,1,w,0)
  g.drawImage(image,0,0,w,h)
  const model=await detector(face)
  const result=model.detect(canvas)
  try{
    const people=face?result.faceLandmarks:result.landmarks
    if(face&&!people.length&&!retry)return detect(image,true,flip,true)
    if(people.length!==1)return {error:people.length?'Crop to one person':face?'No clear face':'No clear pose'}
    const ratio=widthPx/heightPx
    const points=people[0].map(({x,y,visibility,presence})=>({
      x:(x-.5)*ratio*(retry?-1:1),y:.5-y,confidence:x<=.005||x>=.995||y<=.005||y>=.995?0:
        face?1:Math.min(visibility??1,presence??1)
    }))
    const mask=result.segmentationMasks?.[0]
    if(!mask)return {points,ratio,retry,photo:face?{
      width:w,height:h,ratio,reverse:retry,data:g.getImageData(0,0,w,h).data
    }:undefined}
    const data=mask.getAsFloat32Array().slice()
    const width=mask.width,height=mask.height
    return {points,ratio,inside(x,y){
      const u=Math.floor((.5+x/ratio)*width),v=Math.floor((.5-y)*height)
      if(u<0||v<0||u>=width||v>=height)return null
      return data[v*width+u]>.5
    }}
  }finally{result.close?.()}
}

// A small native-resolution crop lets the profile pass find the physical
// edge near the coarse segmentation mask. Keep the displayed handedness.
export function hipCrop(image,flip,{points,ratio}){
  const hips=[points[23],points[24]].filter(p=>p.confidence>=.55)
  if(!hips.length)return
  const mean=axis=>hips.reduce((sum,p)=>sum+p[axis],0)/hips.length
  const x=mean('x'),y=mean('y'),side=.32
  const h=image.naturalHeight,w=Math.min(1024,Math.round(h*side))
  const canvas=document.createElement('canvas')
  canvas.width=canvas.height=w
  const g=canvas.getContext('2d')
  if(flip)g.setTransform(-1,0,0,1,w,0)
  g.drawImage(image,(ratio/2+(flip?-x:x)-side/2)*h,(.5-y-side/2)*h,side*h,side*h,0,0,w,w)
  return {crop:{x,y,side},photo:{width:w,height:w,data:g.getImageData(0,0,w,w).data}}
}

// A face in a full-length reference can be too small for the face detector.
// Crop around pose landmarks and transform detections back into photo space.
export async function detectHead(image,flip,body){
  body??=await detect(image,false,flip)
  if(body.error)return body.error==='No clear pose'?detect(image,true,flip):body
  const [nose]=body.points,a=body.points[11],b=body.points[12]
  if(nose.confidence<.5)return {error:'Face is obscured'}
  const side=Math.min(1,Math.max(.14,Math.abs(nose.y-(a.y+b.y)/2)*2.6))
  const canvas=document.createElement('canvas')
  canvas.width=canvas.height=512
  const g=canvas.getContext('2d')
  if(flip)g.setTransform(-1,0,0,1,512,0)
  const h=image.naturalHeight,x=body.ratio/2+(flip?-1:1)*nose.x,y=.5-nose.y
  g.drawImage(image,(x-side/2)*h,(y-side/2)*h,side*h,side*h,0,0,512,512)
  const data=await detect(canvas,true)
  if(data.error)return data
  data.crop={x:nose.x,y:nose.y,side}
  for(const p of data.points){
    p.x=nose.x+p.x*side;p.y=nose.y+p.y*side
    if(Math.abs(p.x)>=body.ratio/2||Math.abs(p.y)>=.5)p.confidence=0
  }
  return data
}
