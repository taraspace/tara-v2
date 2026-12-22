import {directLibrary} from '../platform/library-cache.js'
import {libraryItems} from '../../services/content-catalog.mjs'
import {characterInstallSize,characterPackages} from '../../services/character-catalog.mjs'
import {managed} from '../../services/package-catalog.mjs'

const extras=directLibrary?[]:[...Object.values(managed),...libraryItems.filter(item=>item.starter)]

// Share the same upper bound between the Companion prompt and the review.
export function editorFileSize(groups=directLibrary?[]:Object.values(characterPackages),addons=extras){
  const needsPython=groups.some(item=>item.id!=='maps')
  const total=characterInstallSize(groups)+addons.reduce((n,item)=>n+item.bytes,0)
  return {total,needsPython}
}
