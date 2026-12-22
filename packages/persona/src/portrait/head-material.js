import {applyLashSlot} from '../studio/material-slots.js'
import {lashColor} from './lash-color.js'
import * as T from 'three'
import {lashTypes,lashDefaults} from './head-properties.js'
import {lashCoverage,lashSize} from './lash-coverage.js'

// Generate only the visible style. Alpha carries the same coverage into GLB.
function coverage(id,layout){
  const canvas=Object.assign(document.createElement('canvas'),{width:lashSize,height:lashSize})
  const image=new ImageData(lashCoverage(id,layout),lashSize,lashSize)
  canvas.getContext('2d').putImageData(image,0,0)
  const t=new T.CanvasTexture(canvas)
  t.anisotropy=8;t.name=id+' coverage'
  return t
}
export const hasHeadMaps=()=>typeof document!=='undefined'&&typeof ImageData!=='undefined'
export function lashTint(settings,color){
  if(settings)color.fromArray(lashColor(settings))
}
export function lashCards(group,head,updatePositions){
  const {faces,vertex,uv}=head.layout.lashAtlas
  const g=new T.BufferGeometry()
  g.setAttribute('position',new T.BufferAttribute(new Float32Array(vertex.length*3),3).setUsage(T.DynamicDrawUsage))
  g.setAttribute('uv',new T.BufferAttribute(uv,2));g.setIndex(new T.BufferAttribute(faces,1))
  const mat=new T.MeshPhysicalMaterial({side:T.DoubleSide,depthWrite:false,transparent:true,alphaTest:.015,specularIntensity:.04})
  mat.name='Eyelash coverage'
  const obj=new T.Mesh(g,mat)
  obj.name='Eyelash cards';obj.visible=false
  obj.receiveShadow=true
  group.add(obj)
  let selected
  return {
    update(current,opts){
      const id=current?.lashStyle,s=opts?.creatorLashes||lashDefaults
      obj.visible=!!current&&!s.bEnableGrooms&&id!=='none'&&lashTypes.includes(id)
      if(!obj.visible)return
      if(selected!==id){
        mat.map?.dispose()
        mat.map=coverage(id,head.layout)
        mat.needsUpdate=true
        selected=id
      }
      mat.roughness=s.Roughness
      lashTint(s,mat.color)
      applyLashSlot(mat,opts??{})
      updatePositions(g,vertex,current.lashes)
    },
    dispose(){obj.removeFromParent();g.dispose();mat.map?.dispose();mat.dispose()}
  }
}
