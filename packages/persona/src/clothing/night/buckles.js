import {regions as bootRegions} from './boots.js'

export {cut,pose,finish} from './boots.js'
export const regions={
  ...bootRegions,
  cords:{...bootRegions.cords,name:'Pull loops'}
}
