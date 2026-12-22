import {digitIdentities} from './digit-presets.js'
import {checkedFootDetail,footFields,sourceFootDetail} from './foot-detail.js'

export const {capture:captureFeet,validate:validateFeet,apply:applyFeet,same:sameFeet}=
  digitIdentities('foot',footFields,sourceFootDetail,checkedFootDetail)
