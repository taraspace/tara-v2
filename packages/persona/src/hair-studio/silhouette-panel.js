import {button,div,download,info,pressed,section} from '../app/ui.js'
import {confirmHairExport} from './export-terms.js'
import {captureSilhouette} from './silhouette.js'

export function silhouetteTools(ctx,ui,area,signal){
  const {stage}=ctx,studio=stage.figure.studio,canvas=stage.renderer.domElement
  const hint=info('At rest, compare the fitted hair with Photo overlay. The mask estimates visible strands without shading or fiber thickness.')
  const status=info('')
  const toggle=button('Show mask',()=>run(false),'Eye','secondary')
  const save=button('Save mask PNG',()=>run(true),'Download','secondary')
  const box=section(ctx,'Hair silhouette',[div('groom-row',toggle,save),hint,status])
  area.append(box)
  let frame
  const moving=()=>stage.model?.preview||stage.model?.hairPlayback||studio.simulation
  function hide(){
    stage.onRender.delete(check)
    frame?.layer.remove()
    frame=null
    toggle.querySelector('span').textContent='Show mask'
    pressed(toggle,false)
    status.textContent=''
  }
  function check(){
    if(!frame)return
    if(moving()||!studio.root.visible||studio.view!==frame.view||studio.view.motion?.version!==frame.version||
      frame.layer.width!==canvas.clientWidth||frame.layer.height!==canvas.clientHeight||
      !frame.projection.equals(stage.camera.projectionMatrix)||!frame.camera.equals(stage.camera.matrixWorld)||
      !frame.root.equals(studio.root.matrixWorld))hide()
  }
  function capture(){
    if(!studio.view||!studio.root.visible||studio.source?.visible)throw Error('Show fitted hair to capture its silhouette.')
    if(moving())throw Error('Pause motion and choose Rest before capturing hair.')
    const w=canvas.clientWidth,h=canvas.clientHeight
    if(!w||!h||w*h>16e6)throw Error('Resize the viewport to capture hair.')
    const {mask,bounds}=captureSilhouette(stage,studio,w,h)
    if(!bounds)throw Error('No visible strands. Frame the hair in the viewport.')
    const layer=document.createElement('canvas')
    layer.width=w;layer.height=h
    layer.style.pointerEvents='none'
    layer.setAttribute('aria-hidden','true')
    const g=layer.getContext('2d'),image=g.createImageData(w,h)
    for(let i=0,j=0;i<mask.length;i++,j+=4){
      image.data[j]=image.data[j+1]=image.data[j+2]=mask[i]
      image.data[j+3]=255
    }
    g.putImageData(image,0,0)
    const {left,right,top,bottom}=bounds
    const clipped=!left||!top||right===w-1||bottom===h-1
    const text='Hair '+(right-left+1)+' × '+(bottom-top+1)+' px in '+w+' × '+h+(clipped?' · touches frame':'')
    return {layer,text,view:studio.view,version:studio.view.motion?.version,projection:stage.camera.projectionMatrix.clone(),
      camera:stage.camera.matrixWorld.clone(),root:studio.root.matrixWorld.clone()}
  }
  async function run(exporting){
    try{
      check()
      if(!exporting&&frame)return hide()
      const snapshot=frame??capture()
      if(exporting){
        save.disabled=true
        if(!await confirmHairExport(ctx.s.look.groom,studio.asset,studio.assetId)||signal.aborted)return
        const png=await new Promise(resolve=>snapshot.layer.toBlob(resolve,'image/png'))
        if(!png)throw Error('Could not encode the mask.')
        if(!signal.aborted)await download(png,'hair-mask.png','image/png')
        return
      }
      frame=snapshot
      canvas.after(frame.layer)
      stage.onRender.add(check)
      toggle.querySelector('span').textContent='Hide mask'
      pressed(toggle,true)
      status.textContent=frame.text
    }catch(error){ctx.error(error)}
    finally{if(exporting)save.disabled=false}
  }
  box.addEventListener('toggle',()=>{if(!box.open)hide()},{signal})
  canvas.addEventListener('pointerdown',hide,{capture:true,signal})
  signal.addEventListener('abort',hide,{once:true})
}
