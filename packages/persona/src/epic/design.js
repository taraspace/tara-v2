import asian from '../survey/asian.identity.json' with {type:'json'}
import {builtInBodies} from '../content/body-presets.js'

// Fitted cards keep a stable project ID but share their base solver inputs.
// Never duplicate or reinterpret the raw coefficients as a new identity.
export function designInputs(inputs){
  return Object.fromEntries(builtInBodies.map(({id,base=id})=>[id,inputs[base]]))
}

// A studio design may carry named symmetric channels in addition
// to tape inputs. Both operations finish before the next measurement edit.
export const designControls=designInputs({asian})
export function solveDesign(native,presets,key){
  const base=native.evaluate(undefined,presets[key]??{})
  const channels=designControls[key]
  if(!channels)return base
  const raw=native.identityControls(base.raw,channels)
  return native.evaluate(raw,{},{initial:raw,solve:false})
}

// Cache each measured preset for the lifetime of its native model. A slider
// query or panel refresh must not advance the live fitter's revision.
const baseCache=new WeakMap()
export function identityBase(native,presets,key){
  let byPreset=baseCache.get(native)
  if(!byPreset)baseCache.set(native,byPreset=new Map())
  if(!byPreset.has(key))byPreset.set(key,native.evaluate(undefined,presets[key],{inspectOnly:true}).raw)
  return byPreset.get(key)
}
