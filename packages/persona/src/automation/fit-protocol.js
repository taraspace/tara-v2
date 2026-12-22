import {z} from 'zod'
import {validAsset} from '../platform/project-file.js'

const fitId=z.uuidv4()
const axis=z.enum(['y','z','negative'])
const distance=z.number().nonnegative()
const count=z.number().int().nonnegative()
const position=z.array(z.number().min(-100000).max(100000)).length(3)
const keypoint=z.union([
  z.strictObject({index:count.max(54411),position}),
  z.strictObject({name:z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/),position})
])
const gaps=z.strictObject({rmsMm:distance,p95Mm:distance,maxMm:distance,over5mm:count,samples:count})

export const commands={
  humanoit_fit_mesh:{
    description:'Fit an OBJ or GLB in the Projects folder without changing the character. Requires control and file access. Use combined for a whole character, body for a headless scan. Axis and OBJ units default to auto. Turn is in degrees. Review RMS and unsigned gaps in mm. The gaps field measures fit to scan. For combined meshes, reverseGaps samples up to 8192 working scan vertices against the fit to flag missed surfaces. Check alignment and limbs before humanoit_apply_fit with the latest fitId.',
    inputSchema:z.strictObject({
      file:z.string().max(255).refine(validAsset).describe('OBJ or GLB filename in the Projects folder.'),
      axis:z.enum(['auto',...axis.options]).optional(),
      units:z.enum(['auto','cm','m','mm']).optional().describe('OBJ only. GLB uses metres.'),
      heightCm:z.number().min(30).max(380).optional(),
      turn:z.literal([0,90,180,270]).optional(),
      variant:z.enum(['combined','body']).optional(),
      keypoints:z.array(keypoint).min(1).max(102).optional().describe('Use the keypoints array from Save points for this scan, with the same registration and zero offset. Give a unique template index or exact point name and [x,y,z] in Y-up cm after axis, units, height and turn. Body excludes head points.'),
      fitFace:z.boolean().optional().describe('Also fit the face on a combined scan. Defaults to true.')
    }),
    outputSchema:z.strictObject({
      fitId,axis,units:z.enum(['cm','m','mm']),heightCm:z.number().positive(),faceFitted:z.boolean(),
      initialRmsMm:distance,fittedRmsMm:distance,finalRmsMm:distance,
      keypointCount:count.positive().max(102).optional(),pinRmsMm:distance.optional(),
      gaps,reverseGaps:gaps.extend({samples:count.positive().max(8192)}).optional()
    })
  },
  humanoit_apply_fit:{
    description:'Apply the latest reviewed fit to the unchanged character. Requires control and file access. Undo restores the previous shape.',
    inputSchema:z.strictObject({fitId}),
    outputSchema:z.strictObject({fitId,applied:z.literal(true),faceFitted:z.boolean()})
  }
}
