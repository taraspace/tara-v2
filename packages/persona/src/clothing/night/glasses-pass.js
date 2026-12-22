import {previewPart,regions} from './glasses.js'

// Even a slightly transmissive rim makes Three redraw the opaque scene
// into a multisampled HDR texture. Use the acetate shader's ambient fallback
// in the editor. Leave clear openings, and respect darker user tints with
// ordinary alpha blending. Captures retain the authored optical materials.
export function glassesPass(renderer){
  const saved=new Map()
  function prepare(material){
    const part=previewPart(material)
    if(!part||!material.visible||saved.has(material))return
    saved.set(material,material.transmission)
    material.transmission=0
    if(part==='lenses'&&material.opacity<=regions.lenses.material.opacity)material.visible=false
  }
  function visit(object){
    if(!object.isMesh)return
    if(Array.isArray(object.material))object.material.forEach(prepare)
    else prepare(object.material)
  }
  function render(scene,camera,live){
    if(!live||saved.size)return renderer.render(scene,camera)
    try{
      // Apply before scene.onBeforeRender clones hair-shadow receivers.
      scene.traverseVisible(visit)
      return renderer.render(scene,camera)
    }finally{
      for(const [material,transmission] of saved){
        material.visible=true
        material.transmission=transmission
      }
      saved.clear()
    }
  }
  return {render}
}
