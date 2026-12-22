// A render pass may borrow a different lighting program without changing
// the source material, its callbacks, or its serialized data. Depth passes
// can still look up cutout parameters on the source.
const sources=new WeakMap()
export const materialSource=material=>sources.get(material)??material

export function materialVariants(compile){
  const originals=new Map(),programs=new Map()
  let frame=0
  function variant(source,key,role){
    if(key==null)return source
    let pool=programs.get(key)
    if(!pool)programs.set(key,pool=new Map())
    let entry=pool.get(source)
    if(entry?.frame===frame)return entry.material
    if(!entry){
      const material=source.clone()
      sources.set(material,materialSource(source))
      material.customProgramCacheKey=()=>source.customProgramCacheKey()+'-'+key
      material.onBeforeCompile=(shader,renderer)=>{
        source.onBeforeCompile(shader,renderer)
        compile(shader,key,role)
      }
      entry={material}
      pool.set(source,entry)
    }else entry.material.copy(source)
    const {material}=entry
    // MeshStandardMaterial.copy resets the defines and skips callbacks
    // and fallback attributes. Maps and custom uniforms stay borrowed.
    material.defines=source.defines
    material.defaultAttributeValues=source.defaultAttributeValues
    material.onBeforeRender=source.onBeforeRender
    if(entry.version!==source.version)material.needsUpdate=true
    entry.version=source.version
    entry.frame=frame
    return material
  }
  function bind(mesh,choose,role){
    const source=mesh.material
    if(!source||originals.has(mesh))return
    const select=m=>m?.isMeshStandardMaterial&&m.visible?variant(m,choose(m,role),role):m
    const material=Array.isArray(source)?source.map(select):select(source)
    if(material===source||Array.isArray(source)&&material.every((m,i)=>source[i]===m))return
    originals.set(mesh,source)
    mesh.material=material
  }
  function restore(){
    for(const [mesh,source] of originals)mesh.material=source
    originals.clear()
  }
  function begin(){restore();frame++}
  function sweep(){
    for(const pool of programs.values())for(const [source,entry] of pool){
      if(entry.frame===frame)continue
      entry.material.dispose()
      pool.delete(source)
    }
  }
  function dispose(){begin();sweep();programs.clear()}
  return {begin,bind,sweep,restore,dispose}
}
