import {builtInBodies} from '../content/body-presets.js'
// Keep the saved ID stable. The launcher reads this without loading either rig.
export const names=Object.freeze(Object.fromEntries(builtInBodies.map(({id,name})=>[id,name])))
export const order=Object.freeze(Object.keys(names))
export const bodyPreset=id=>builtInBodies.find(p=>p.id===id)
export const presetsFor=engine=>engine==='epic'?order:[]
// Blend sources use the base solver without post-fit contours or posing.
// Keep derived cards in the gallery and Compare, out of this donor list.
export const donorsFor=engine=>presetsFor(engine).filter(id=>!bodyPreset(id).base)
export const defaultPresetFor=engine=>presetsFor(engine)[0]
export const engines={epic:'MetaHuman',momentum:'Momentum',tara:'Tara body'}
