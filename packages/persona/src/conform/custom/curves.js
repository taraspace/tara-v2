// Tables are installed separately.
import tables from '../../epic/tables.js'
export const {customFaceCurves}=import.meta.env?.HUMANOIT_PROFILE_ONLY?{customFaceCurves:[]}:tables['conform/custom/curves.js']
