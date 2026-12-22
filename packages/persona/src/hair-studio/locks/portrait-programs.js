// The player and editor share exactly the same coverage, light and tip
// functions. Only animation sampling, compact paths and rail tangents differ.
import {cardVertex,cardFragment,detailVertex,detailFragment,shadowVertex,shadowFragment} from './render-shaders.js'
import {portraitDirectGLSL} from './portrait-pose.js'
import {supportGLSL} from './support.js'

// Specialize just the two texel addresses. Keep the solver's packing,
// interpolation, empty bounds and projection intact. The editor streams two
// sheets, while a game has all keys in one texture array. xy and zw are
// [first row, layer] for the keys on either side of the playhead.
const tiled=supportGLSL
  .replace('uniform highp sampler2D supportA,supportB;',
    'uniform highp sampler2DArray supportAtlas;\nuniform highp ivec4 supportTiles;')
  .replace('sampler2D sheet','ivec2 tile')
  .replace('texelFetch(sheet,uv,0)','texelFetch(supportAtlas,ivec3(uv.x,uv.y+tile.x,tile.y),0)')
  .replace('supportDepth(supportA,','supportDepth(supportTiles.xy,')
  .replace('supportDepth(supportB,','supportDepth(supportTiles.zw,')

function vertex(source){
  if(!source.includes(supportGLSL)||/\b(supportA|supportB|sheet)\b/.test(tiled))
    throw Error('Incompatible contact shader for the game player.')
  return portraitDirectGLSL+source.replace(supportGLSL,tiled)
}

export const portraitPrograms={
  cardVertex:vertex(cardVertex),cardFragment,
  detailVertex:vertex(detailVertex),detailFragment,
  shadowVertex:vertex(shadowVertex),shadowFragment
}
