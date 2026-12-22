export {digitControls,digitPresets} from './controls.js'
import {createFolds} from './folds.js'
import {createWristRelief} from './wrist-relief.js'
import {digitAngles} from './angles.js'
import {createDigitSculpt} from './sculpt.js'
import {createNailMask} from './nails.js'

export function createExtremities(data){
  let nails
  const folds=createFolds(data),relieve=createWristRelief(data)
  return {
    angles:digitAngles,
    sculpt:createDigitSculpt(data),
    finish(out,values,options){
      return relieve(folds(out,values,options),values,options?.rest)
    },
    get nailMask(){return nails??=createNailMask(data)}
  }
}
