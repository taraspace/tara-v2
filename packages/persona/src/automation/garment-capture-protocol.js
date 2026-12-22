import {z} from 'zod'

const unit=z.number().min(0).max(1)
const roi=z.strictObject({x:unit,y:unit,width:unit.min(.01),height:unit.min(.01)})
  .refine(r=>r.x+r.width<=1&&r.y+r.height<=1,'Keep the entire crop within the frame.')
// A second full view cannot stand in for inspection of the defining detail.
const detail=r=>!r||r.width<=.5&&r.height<=.5&&r.width<=4*r.height&&r.height<=4*r.width
const angle=z.enum(['front','left','right','back','threeQuarter','current'])
const lighting=z.enum(['current','grazing','sweep'])
const id=z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/)
const version=z.uuidv4(),revision=z.int().nonnegative()
const cameraKey=z.string().min(1).max(1024)
const wizard=z.strictObject({
  wizardId:z.uuid(),revision,nodeId:z.string().regex(/^(clothing|apparel-\d+)$/),
  feature:z.string().trim().min(1).max(80),
  referenceRoi:roi.optional().describe('Optional independent crop of the approved dressed view. Defaults to the fitted crop.')
})

export const commands={
  humanoit_capture_garment_detail:{
    description:'Render a worn layer in the assembled editor at native detail resolution. Use id and version from humanoit_list_outfit. Pause motion and spin. Choose area (wearer side) OR roi (x,y,width,height fractions from top left of a full 1024×1152 humanoit_capture at the same angle). Size is the long edge per tile. Sweep shows current light and two opposing grazing keys on one camera. Reuse roi and expectedCameraKey to detect drift. With wizard, supply the declared feature and front or left, current or sweep. This publishes a matched approved-reference detail and returns the wizard id and revision. Otherwise returns PNG and camera metadata. Requires control and viewport capture.',
    inputSchema:z.strictObject({
      id,version,angle:angle.default('front'),lighting:lighting.default('current'),
      area:z.enum(['shoulder','cuff','wrap','hip']).optional(),side:z.enum(['left','right']).default('left'),
      roi:roi.optional().describe('In wizard mode both crops must be at most 0.5 per axis with a width:height ratio from 1:4 to 4:1.'),
      size:z.int().min(512).max(2048).default(1024).describe('Up to 1024 for sweeps or 1536 for matched pairs.'),
      expectedCameraKey:cameraKey.optional(),wizard:wizard.optional()
    }).refine(a=>!!a.area!==!!a.roi,'Choose area or roi.')
      .refine(a=>!a.wizard||['front','left'].includes(a.angle)&&a.lighting!=='grazing','Match the approved front or left in current or sweep lighting.')
      .refine(a=>!a.wizard||detail(a.roi)&&detail(a.wizard.referenceRoi),'Choose a detail crop for both reference and result.')
      .refine(a=>a.size<=(a.lighting==='sweep'?1024:a.wizard?1536:2048),'Use up to 1024 for sweeps or 1536 for matched pairs.'),
    // The MCP server separates the optional image from structured metadata.
    outputSchema:z.strictObject({
      id,revision:revision.optional(),version,angle,lighting,
      roi,cameraKey,width:z.int().positive(),height:z.int().positive(),
      image:z.strictObject({mimeType:z.literal('image/png'),data:z.string().min(1).max(24*1024*1024)}).optional()
    })
  }
}
