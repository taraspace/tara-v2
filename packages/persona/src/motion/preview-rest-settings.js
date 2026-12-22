// The renderer reads the finish live. Use this same projection for warm
// decoders and persisted loops, including chair and motion-capture pages.
// Unknown settings default to affecting the bake.
export function motionSettings(settings){
  if(!settings)return settings
  const {width,coverage,tint,accent,gloss,color,hairColor,roots,tips,wire,title,libraryId,recentId,
    strandDetail,adaptiveStrands,strandDepth,strandChroma,tipFullness,rootFade,rootColor,rootLength,rootFeather,rootOffsets,guideWidths,lockGroups,
    edits=[],renderMode='hybrid',friction=100,...shape}=settings
  if(renderMode==='hybrid')shape.friction=friction
  return {...shape,renderMode,edits:edits.filter(e=>e.op!=='Tint'&&e.op!=='Untint')}
}
