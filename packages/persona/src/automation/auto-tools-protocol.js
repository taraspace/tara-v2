import {z} from 'zod'
import {pattern,garmentName} from './outfit-protocol.js'
import {diagnostics} from './blocks-protocol.js'

const record=z.record(z.string(),z.unknown())
const rows=z.array(record).max(2048)
const warnings=z.array(z.string().max(300)).max(256)

export const commands={
  humanoit_auto_sew_pattern:{
    description:'Propose CLO-style sewing joins for a sewn pattern without editing the outfit. Matches panel edges by length, placement and laterality, reports skipped pairs, and diagnoses mismatches on existing seams with suggested fixes. Pass apply:true to also return a new pattern with the proposed seams added (still not worn). Review low-confidence joins and add split/M:N spans manually, then create or update the layer with humanoit_set_pattern. Requires control.',
    inputSchema:z.strictObject({pattern,apply:z.boolean().default(false)}),
    outputSchema:z.strictObject({proposal:z.strictObject({seams:rows,skipped:rows,warnings}),mismatches:rows,
      pattern:pattern.optional(),diagnostics:diagnostics.optional()}),
    readOnly:true
  },
  humanoit_auto_arrange_pattern:{
    description:'Infer where each sewn panel belongs on the avatar (torso front/back, arms, legs, neck, free) from names, geometry and the seam graph, and propose a 3D arrangement. Pass apply:true to return the pattern with placement/layout/rotation/offset/attach applied. The attach regions drive limb wrapping in the preview fit. Requires control.',
    inputSchema:z.strictObject({pattern,apply:z.boolean().default(false),
      options:z.record(z.string(),z.union([z.number(),z.boolean(),z.string()])).optional()}),
    outputSchema:z.strictObject({arrangement:z.strictObject({panels:rows,warnings}),
      pattern:pattern.optional(),diagnostics:diagnostics.optional()}),
    readOnly:true
  },
  humanoit_import_dxf:{
    description:'Convert a DXF-AAMA/ASTM pattern file (ASCII text, mm or inches) into a Humanoit sewn pattern with panels, curved edges and validation diagnostics. Does not edit the outfit. Seams are not inferred from the DXF; use humanoit_auto_sew_pattern afterwards. Requires control.',
    inputSchema:z.strictObject({text:z.string().min(1).max(8000000),name:garmentName.optional(),
      spacing:z.number().min(5).max(100).optional(),mmScale:z.number().positive().max(1000).optional()}),
    outputSchema:z.strictObject({pattern,diagnostics,unitsMm:z.number(),bounds:record,panelCount:z.int(),warnings}),
    readOnly:true
  },
  humanoit_export_dxf:{
    description:'Export a sewn pattern as ASCII DXF (AAMA-style PERIMETER/SEAM layers, millimetres, Y up). Does not edit the outfit. Requires control.',
    inputSchema:z.strictObject({pattern}),
    outputSchema:z.strictObject({dxf:z.string(),bytes:z.int(),panels:z.int()}),
    readOnly:true
  }
}
