import {Vector3} from 'three'
import {button,div,span} from '../app/ui.js'
import {scalpOrigin} from './scalp-field.js'
import {captureSilhouette} from './silhouette.js'
import {boxFit} from './fit-shape.js'

function frontScale(stage,studio,h){
  const {camera}=stage,{matrixWorld}=studio.root
  const eye=camera.position.clone().applyMatrix4(matrixWorld.clone().invert())
  const head=new Vector3(...scalpOrigin)
  if(eye.sub(head).normalize().z<.94)throw Error('Face the camera straight on to match the front outline.')
  const y=head.clone().applyMatrix4(matrixWorld).project(camera).y
  head.y+=.01
  const scale=(head.applyMatrix4(matrixWorld).project(camera).y-y)*h/20
  if(!(scale>0))throw Error('Use an upright front view.')
  return scale
}

export function boxButton(ctx,signal,apply){
  const {stage}=ctx,studio=stage.figure.studio,canvas=stage.renderer.domElement
  let close
  const buttonEl=button('Match front box',()=>{
    if(close)return close()
    try{
      if(!studio.root.visible||studio.source?.visible||!studio.view||studio.simulation||
        stage.model?.preview||stage.model?.hairPlayback)throw Error('Show the resting hairstyle in front view first.')
      const w=canvas.clientWidth,h=canvas.clientHeight
      if(!w||!h||w*h>16e6)throw Error('Resize the viewport before fitting.')
      const scale=frontScale(stage,studio,h)
      const {bounds}=captureSilhouette(stage,studio,w,h)
      if(!bounds||!bounds.left||!bounds.top||bounds.right===w-1||bounds.bottom===h-1)
        throw Error('Zoom out to leave space around the entire hairstyle.')
      const view=studio.view,camera=stage.camera.matrixWorld.clone(),projection=stage.camera.projectionMatrix.clone()
      const prompt=span('hair-reference-prompt','Drag a box around the target hairstyle. Release to apply. Esc cancels.')
      const edge=div('hair-fit-edge')
      const layer=div('hair-reference-target',edge,prompt)
      const draw=({left,top,right,bottom})=>Object.assign(edge.style,{
        left:left+'px',top:top+'px',width:right-left+1+'px',height:bottom-top+1+'px'
      })
      draw(bounds)
      let start
      const check=()=>{
        if(view!==studio.view||!studio.root.visible||studio.simulation||canvas.clientWidth!==w||canvas.clientHeight!==h||
          !stage.camera.matrixWorld.equals(camera)||!stage.camera.projectionMatrix.equals(projection))close?.()
      }
      const cancel=e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();close?.()}}
      close=()=>{
        stage.onRender.delete(check)
        window.removeEventListener('keydown',cancel,true)
        window.removeEventListener('blur',close)
        buttonEl.querySelector('span').textContent='Match front box'
        layer.remove()
        close=null
      }
      const point=e=>{
        const r=layer.getBoundingClientRect()
        return {x:Math.max(0,Math.min(w-1,e.clientX-r.left)),y:Math.max(0,Math.min(h-1,e.clientY-r.top))}
      }
      function target(e){
        const {x,y}=point(e)
        return {left:Math.min(start.x,x),right:Math.max(start.x,x),top:Math.min(start.y,y),bottom:Math.max(start.y,y)}
      }
      layer.onpointerdown=e=>{
        if(e.button||start)return
        e.preventDefault()
        layer.setPointerCapture(e.pointerId)
        start={...point(e),id:e.pointerId}
      }
      layer.onpointermove=e=>{if(start?.id===e.pointerId)draw(target(e))}
      layer.onpointercancel=layer.onlostpointercapture=()=>close?.()
      layer.onpointerup=e=>{
        if(start?.id!==e.pointerId||!close)return
        check()
        if(!close)return
        const box=target(e)
        close()
        try{apply(boxFit(bounds,box,scale),'commit')}catch(error){ctx.error(error)}
      }
      buttonEl.querySelector('span').textContent='Cancel box'
      stage.onRender.add(check)
      window.addEventListener('keydown',cancel,true)
      window.addEventListener('blur',close)
      canvas.parentElement.append(layer)
    }catch(error){ctx.error(error)}
  },'Scan','secondary fill')
  signal.addEventListener('abort',()=>close?.(),{once:true})
  return buttonEl
}
