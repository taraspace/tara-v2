import {makeupTypes} from './makeup.js'
import {skinMask} from './paint-skin.js'
import {eyeMask} from './paint-eyes.js'
import {lipMask} from './paint-lips.js'

export const maskNames=['Foundation',...Object.values(makeupTypes).flat().filter(id=>id!=='None')]
export function authoredMask(id){
  if(makeupTypes.Eyes.includes(id))return eyeMask(id)
  if(makeupTypes.Lips.includes(id))return lipMask(id)
  return skinMask(id)
}
