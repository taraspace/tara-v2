import {digitLibrary} from './digit-library.js'
import {validateFeet} from '../extremities/foot-presets.js'

export const {list:listFeet,save:saveFeet,rename:renameFeet,remove:deleteFeet}=digitLibrary('foot',validateFeet)
