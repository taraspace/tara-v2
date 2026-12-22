import {garmentSlot} from '../clothing/definitions.js'

// A live layer is a child of the figure. In decoded playback a single
// group contains all the meshes, identified by their original garment ID.
export function garmentMeshes(group,preview,slot){
  const meshes=[]
  for(const layer of group.children){
    if(!layer.visible)continue
    if(layer===preview?.group){
      for(const mesh of layer.children){
        if(!mesh.visible)continue
        const item=preview.items.find(i=>i.id===mesh.userData.previewGarmentId)
        if(garmentSlot(item?.type)===slot)meshes.push(mesh)
      }
    }else if(garmentSlot(layer.userData.ultrahumanGarment?.type)===slot){
      for(const mesh of layer.children)if(mesh.visible&&mesh.isMesh)meshes.push(mesh)
    }
  }
  return meshes
}
