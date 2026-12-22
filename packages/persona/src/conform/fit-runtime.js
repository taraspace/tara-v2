const V=54412,B=342
export function packModel(b){
  if(b?.engine!=='epic'||b.vertexCount!==V||b.jointNames.length!==B||b.rawNames.length!==429||
     b.globalCount!==15||b.shapeCount!==379||b.triangles.length!==326460)
    throw Error('Template fitting requires the matching 5.9 body archive.')
  // Copy only the rig fields used by this worker. Typed array views into
  // a character archive must never transfer their shared backing store.
  const model={vertexCount:V,jointNames:b.jointNames,rawNames:b.rawNames,surface:b.surface,dependent:b.dependent,
    topology:{offsets:b.topology.offsets.slice(),neighbors:b.topology.neighbors.slice()}}
  for(const name of ['base','globalBasis','basisOffsets','basisIds','basis','offsets','jointIds','weights',
    'jointBase','jointBasis','jointRotation','parents','triangles'])model[name]=b[name].slice()
  return model
}
