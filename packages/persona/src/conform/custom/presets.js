import tables from '../../epic/tables.js'
import {readScanProfile} from '../../character/direct.js'
import {customFaceCurves as installedCurves} from './curves.js'
const scan=import.meta.env?.HUMANOIT_PROFILE_ONLY?await readScanProfile():null
export const {faceVertexCount,customKeypoints,customFaceLandmarks,maskNames,controlGroups,pipelines}=scan??tables['conform/custom/presets.js']
export const customFaceCurves=scan?.customFaceCurves??installedCurves
