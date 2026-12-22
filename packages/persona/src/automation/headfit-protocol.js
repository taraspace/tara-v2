import {z} from 'zod'
import {validAsset} from '../platform/project-file.js'

const turn=z.literal([0,90,180,270])
const pixel=z.int().min(0).max(899)
const count=z.int().nonnegative()
const mm=z.number().nonnegative()
const region=z.strictObject({
  n:count,mean:mm,p90:mm,withinMm:z.strictObject({'0.5':count,'1':count,'2':count})
})
const validation=z.record(z.string(),region)
const regression=z.strictObject({region:z.string(),metric:z.enum(['mean','p90']),increaseMm:mm,n:count})
const pose=z.strictObject({
  expression:z.union([z.string(),z.record(z.string(),z.number())]),
  measured:count,degenerate:count,low:count,reversed:count,min:z.number(),vertices:z.array(count).length(3)
})
const motion=z.strictObject({
  channel:z.literal('blink'),threshold:mm,steps:z.literal(101),extraPoses:count.min(16),
  flaggedSteps:count,worst:pose,flags:z.array(pose)
})
const stage={accepted:z.boolean(),reason:z.string()}
const volume=z.strictObject({
  pitchMm:mm,open:count,compared:count,clipped:z.boolean(),valid:z.boolean(),
  regions:z.record(z.string(),z.strictObject({iou:mm.max(1),missingMl:mm,extraMl:mm,unionMl:mm}))
})
export const detail=z.strictObject({
  before:volume,after:volume,triangles:z.strictObject({before:validation,after:validation}),
  passes:z.array(z.strictObject({...stage,mode:z.enum(['vault','fine']),added:count}))
})
const angle=z.strictObject({
  yaw:count,tilt:z.int(),clipped:z.boolean(),iou:mm.max(1).nullable(),common:count,
  depthMm:mm.nullable(),normalDeg:mm.nullable(),normals:count,patches:count,curvaturePerMm:mm.nullable(),edgeMm:mm.nullable(),missing:count,extra:count,
  peak:z.strictObject({x:count,y:count,mm:z.number()}).nullable()
})
const distances=z.record(z.string(),z.strictObject({n:count,meanMm:mm,p90Mm:mm}))
const summary=z.strictObject({
  measured:count,iou:mm.max(1).nullable(),depthMm:mm.nullable(),edgeMm:mm.nullable(),
  normalDeg:mm.nullable(),curvaturePerMm:mm.nullable(),worst:angle.nullable(),
  toScan:distances,fromScan:distances,sections:z.array(z.strictObject({y:z.number(),
    delta:z.strictObject({minX:z.number(),maxX:z.number(),minZ:z.number(),maxZ:z.number()}).nullable()}))
})
export const orbitSummary=z.strictObject({
  before:summary.nullable(),after:summary,regressions:z.array(z.strictObject({
    direction:z.enum(['toScan','fromScan']),region:z.string(),increaseMm:mm.nullable()
  }))
})
const orbit=orbitSummary.extend({angles:z.array(angle).length(42)})
const image=z.strictObject({mimeType:z.literal('image/png'),data:z.string().min(1).max(8*1024*1024)})
const marks=z.array(z.tuple([pixel,pixel])).length(7)
const fitId=z.uuidv4(),overviewId=z.uuidv4()
export const commands={
  humanoit_head_overview:{
    description:'Render an isolated head GLB or OBJ from Projects as the 900 × 900 Face Precision landmark image. Repeat with another turn until frontal. Include wizardId to publish this overview in Head and track its measured fit. Requires control, project files and captures.',
    inputSchema:z.strictObject({file:z.string().max(255).refine(validAsset),turn:turn.default(0),wizardId:z.uuid().optional()}),
    outputSchema:z.strictObject({
      overviewId,turn,labels:z.array(z.string()).length(7),
      image
    })
  },
  humanoit_fit_head:{
    description:'Preview editable head changes. guardMotion attempts a bounded eye rollback, refine adds up to 64 safe precision points. Both default off. On a verified bald scan use intensive:true for guarded multi-scale refinement up to 256 total, held-out triangle centres and masked 1 mm volume overlap. Intensive also returns a 42-view depth map, visible surface distances both ways, contour gaps, normal and curvature errors and section deltas. Requires captures for intensive. Inspect open rays, validity, skull and lips separately. Every candidate is checked across 101 blink steps and 16 other poses. A null fitId means no safe change. Supply seven [x,y] pixel pairs from the latest head overview, origin top left. Mark four eye corners from screen left to right, nose tip, nose base and front of chin. Compare reserved surface distances in mm by region, including regressions. Keep fitBite off unless jaw and dental changes are intended. Requires control and project files.',
    inputSchema:z.strictObject({
      overviewId,marks,fitBite:z.boolean().default(false),
      guardMotion:z.boolean().default(false),refine:z.boolean().default(false),intensive:z.boolean().optional()
    }),
    outputSchema:z.strictObject({
      fitId:fitId.nullable(),alignmentRmsMm:mm,initial:validation,sliders:validation,final:validation,
      guardMotion:z.strictObject({...stage,initialFlags:count,restored:z.record(z.string(),z.number())}).nullable(),
      refinement:z.strictObject({...stage,added:count.max(64),peakMm:mm.optional(),protectedMm:mm.optional()}).nullable(),
      orbit:orbit.optional(),image:image.optional(),detail:detail.optional(),addedPoints:count.max(256),motion,safetyFlags:z.array(z.string()),
      samples:count,excludedSamples:count,normalWarnings:count,regressions:z.array(regression),
      limits:z.array(z.string()),controls:count,stop:z.string()
    })
  },
  humanoit_verify_head:{
    description:'Measure the current editable head without changing it. Pass the overviewId from the intensive fit to reuse the frozen scan registration after edits. For a new baseline use a fresh standalone overview and its seven marks. Returns 42 views, bidirectional surface distances, section deltas and a heatmap. Check scan quality and registration separately. Requires control, project files and captures.',
    readOnly:true,
    inputSchema:z.strictObject({overviewId,marks:marks.optional()}),
    outputSchema:z.strictObject({orbit,image,alignmentRmsMm:mm})
  },
  humanoit_apply_head_fit:{
    description:'Apply the latest reviewed isolated head preview to the unchanged character. Undo restores the prior shape. Requires control and project files.',
    inputSchema:z.strictObject({fitId}),outputSchema:z.strictObject({fitId,applied:z.literal(true)})
  }
}
