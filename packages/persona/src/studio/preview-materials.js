// One pass per stage, including the comparison figure. A new fill can
// provide its own pass in the registry without changing the stage or the
// garment library. A standard draw keeps Three's original surface lights.
function studioMaterials(){
  const shadows=[]
  function prepare({figure,reference,renderer,camera}){
    for(const source of [figure,reference]){
      if(!source?.strandShadows)continue
      shadows.push(source.strandShadows)
      source.strandShadows.prepare(renderer,camera)
    }
  }
  function restore(){while(shadows.length)shadows.pop().restore()}
  return {prepare,restore,dispose:restore}
}

export function previewMaterials(){
  let factory,pass
  function restore(){pass?.restore()}
  function dispose(){
    pass?.dispose()
    pass=factory=null
  }
  function prepare(draw){
    const make=draw.pipeline?.createPass??studioMaterials
    if(factory!==make){
      dispose()
      pass=make()
      factory=make
    }
    try{pass.prepare(draw)}
    catch(error){restore();throw error}
  }
  return {prepare,restore,dispose}
}
