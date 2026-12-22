import {strToU8} from 'fflate'
import {packWardrobe} from './wardrobe.js'

// Measure the actual serialized wardrobe, including shared images only once.
// Use the same limit for proposed edits, bakes and saved projects.
export const wardrobeBudget=32e6
export function checkWardrobeSize(wardrobe){
  const data=packWardrobe(wardrobe)
  const bytes=strToU8(JSON.stringify(data))
  if(bytes.length>wardrobeBudget)throw Error('Reduce garment textures or layers to keep the wardrobe under 32 MB.')
  return {data,bytes}
}
