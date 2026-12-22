import {z} from 'zod'
import {commands as controls} from './controls-protocol.js'

const capture=controls.humanoit_capture
const layer={
  id:z.string().regex(/^[A-Za-z0-9_-]{1,80}$/),
  version:z.uuidv4(),
  map:z.enum(['strain','contact'])
}
const unit=z.number().min(0).max(1)
const panel=z.strictObject({
  id:z.string().min(1).max(80),vertices:z.int().positive(),
  strainPercent:z.strictObject({min:z.number(),mean:z.number(),max:z.number()}),
  contact:z.strictObject({mean:unit,max:unit,nearFraction:unit})
})

export const commands={
  humanoit_garment_fit_map:{
    description:'Capture strain or body proximity on one visible sewn pattern. Use id and version from humanoit_list_outfit. Pause motion and leave Pattern first. Returns the chosen PNG and both signed strain (%) and relative contact (0–1) per panel. Contact cannot measure pressure or identify crossings. Requires control and viewport capture.',
    inputSchema:capture.inputSchema.extend(layer),
    outputSchema:capture.outputSchema.extend({
      ...layer,baked:z.boolean(),fitStatus:z.string().max(80).optional(),
      legend:z.string().max(500),panels:z.array(panel).min(1).max(64)
    }),
    readOnly:true
  }
}
