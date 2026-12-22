import {SRGBColorSpace,Vector3,WebGLRenderTarget} from 'three'
import {cameraForReference} from '../reference-camera.js'
import {adjusted,sliders} from '../../precision/solve/parameters.js'
import {detect} from './detect.js'
import {irisPositions,refineIris,inwardError,refineSpacing,irisMotionGuard} from './iris-height.js'

// Sample the final camera after registration. Using the same detector on
// both images includes corneal refraction and actual lid/lash occlusion.
export async function fitIris(ctx,state,target,camera,valid,progress,baseline=state.head){
  const params=sliders(state.head)
  const param=params.find(p=>p.key==='irisHeight')
  if(!param||Math.abs(camera?.yaw||0)>15||Math.abs(camera?.pitch||0)>15)return
  const {renderer,figure,scene}=ctx.stage
  const w=640,h=768
  const view=cameraForReference()('Front',camera,w,h,w/.20,w/2,h/2)
  const model=ctx.fitIdentity(false,state)
  const center=new Vector3().fromArray(model.joints,ctx.body.jointNames.indexOf('head')*3)
  center.y+=.052;center.z+=.024
  view.position.add(center).add(figure.group.position)
  view.updateMatrixWorld()
  const surface=new WebGLRenderTarget(w,h,{colorSpace:SRGBColorSpace,samples:4})
  const canvas=Object.assign(document.createElement('canvas'),{width:w,height:h})
  const g=canvas.getContext('2d'),frame=g.createImageData(w,h),buf=new Uint8Array(w*h*4)
  const change=(s,p,d)=>({...s,head:adjusted(s.head,[p],[d])})
  async function read(m){
    const prev=renderer.getRenderTarget()
    try{
      figure.update(m,{...state.look,shade:'studio'})
      renderer.setRenderTarget(surface)
      renderer.clear()
      renderer.render(scene,view)
      renderer.readRenderTargetPixels(surface,0,0,w,h,buf)
    }finally{renderer.setRenderTarget(prev)}
    for(let i=0;i<h;i++)frame.data.set(buf.subarray(4*w*i,4*w*(i+1)),4*w*(h-1-i))
    g.putImageData(frame,0,0)
    return irisPositions(await detect(canvas,true))
  }
  try{
    await progress('Measuring iris position',true)
    const before=await read(model)
    if(!before)return
    const trials=new Map()
    const result=await refineIris(target.height,before.height,param,async d=>{
      await progress('Fitting iris position',true)
      const candidate=change(state,param,d),m=ctx.fitIdentity(false,candidate)
      if(!valid(candidate,m))return
      const row=await read(m)
      trials.set(d,row)
      return row?.height
    })
    const fitted=result?change(state,param,result.delta):state
    const sample=result?trials.get(result.delta):before
    const globe=params.find(p=>p.key==='globeOut')
    const frontal=Math.abs(camera?.yaw||0)<=6&&Math.abs(camera?.pitch||0)<=8
    const spacing=frontal?await refineSpacing(target,sample,globe,async d=>{
      await progress('Checking pupil spacing',true)
      const candidate=change(fitted,globe,d),m=ctx.fitIdentity(false,candidate)
      if(!valid(candidate,m))return
      return read(m)
    }):undefined
    const safe=irisMotionGuard(ctx.body,baseline,progress)
    if(spacing){
      const candidate=change(fitted,globe,spacing.delta)
      if(await safe(candidate.head))return {state:candidate,result,spacing,inward:spacing.after}
    }
    if(result&&await safe(fitted.head))
      return {state:fitted,result,inward:inwardError(target,sample),motionRejected:!!spacing}
    return {state,inward:inwardError(target,before),motionRejected:!!(result||spacing)}
  }finally{surface.dispose()}
}
