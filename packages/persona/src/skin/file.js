import {unpackFaceMap} from './face-map.js'
import {validateLipLook} from '../lips/map.js'
import {appearanceControls} from '../portrait/complexion.js'
import {accents} from '../portrait/accents.js'
import {readSkin,skinControls,libraryId} from './parameters.js'

const validTone=s=>typeof s==='string'&&/^#[0-9a-f]{6}$/i.test(s)
const lipControls=[...appearanceControls,...accents].filter(c=>c.group==='Lips')

// Skin files include the finish that was used to light the custom chart.
// Old skin exports omit this section and leave the current lips untouched.
export function skinValues(look){
  const values=readSkin(look)
  values.skinLibrary=libraryId(look.skinLibrary)
  if(validTone(look.skin))values.skin=look.skin
  values.faceMap=look.faceMap||null
  if(look.lipMap!=null){
    values.lipMap=look.lipMap
    for(const c of lipControls)values[c.id]=look[c.id]??c.default??0
  }
  return values
}

export function readSkinFile({format,skin}){
  if(!['humanoit-skin-1','forma-skin-1'].includes(format)||!skin||!validTone(skin.skin)||!skinControls.every(({id})=>
    Number.isFinite(skin[id])||!(id in skin)&&/^(skinTile|skinPatch|skinBodyDefinition|skinBodyTexture|skinMap|skinClusters|skinCheekOil|skinOilBreak|skinGrain|skinPoreZone)/.test(id)))
    throw Error('Invalid skin file')
  if(skin.faceMap!=null)unpackFaceMap(skin.faceMap)
  validateLipLook(skin)
  const values=skinValues(skin)
  if(values.lipMap)for(const c of lipControls){
    const v=values[c.id]
    if(c.type==='color'?!validTone(v):!Number.isFinite(v)||v<0||v>100)throw Error('Invalid lip finish')
  }
  return values
}
