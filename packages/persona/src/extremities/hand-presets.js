import {digitIdentities} from './digit-presets.js'
import {checkedHandDetail,handFields,sourceHandDetail} from './hand-detail.js'

export const {capture:captureHands,validate:validateHands,apply:applyHands,same:sameHands}=
  digitIdentities('hand',handFields,sourceHandDetail,checkedHandDetail)
