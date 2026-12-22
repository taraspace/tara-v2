import {normalizeMaterial,shaderDefaults} from './shader-settings.js'

// Keep the same thread and dye through the ankle, with a denser heel and a
// sheer toe cap. Fit, contact, strength, existing tears and side stay intact.
export function applySheerKnit(item,version=2){
  if(item?.type!=='stocking')throw new TypeError('Expected a stocking garment')
  const yarn={...shaderDefaults('hosiery'),color:'#514950',roughness:.71,
    specularStrength:.39,secondaryTint:'#a8e8fb',rimColor:'#a1c0d2'}
  for(const [name,opacity] of Object.entries({whole:.81,leg:.81,heel:.89,toe:.86})){
    const knitVersion=typeof version==='function'?version(name):version
    item.regions[name].material=knitVersion===1?{...yarn,opacity}:normalizeMaterial({...yarn,opacity,knitVersion})
  }
  return item
}

function legacyKnit([key,{material}]){
  return key!=='band'&&material.shader==='hosiery'&&(material.knitVersion??1)===1
}
export function canUpgradeSheerKnit(item){
  return item?.type==='stocking'&&Object.entries(item.regions).some(legacyKnit)
}

// Upgrade in place, retaining the old multiplier and all edited appearance
// values. A band or a replacement fabric keeps its own material.
export function upgradeSheerKnit(item){
  if(item?.type!=='stocking')throw new TypeError('Expected a stocking garment')
  for(const [,region] of Object.entries(item.regions).filter(legacyKnit)){
    region.material=normalizeMaterial({...region.material,knitVersion:2})
  }
  return item
}
