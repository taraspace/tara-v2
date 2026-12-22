import {z} from 'zod'
import {pattern,patternKind,fabric,color,baseCoverage,garmentName} from './outfit-protocol.js'

const id=z.string().regex(/^[A-Za-z0-9_-]{1,80}$/)
const params=z.record(z.string(),z.number()).optional()
const parameter=z.strictObject({
  name:id,label:z.string().max(80),min:z.number(),max:z.number(),default:z.number(),step:z.number().positive(),unit:z.string().max(16)
})
const panelInfo=z.strictObject({
  id:z.string().max(80),points:z.int(),areaMm2:z.number(),perimeterMm:z.number(),placement:z.enum(['front','back'])
})
const seamInfo=z.strictObject({
  index:z.int(),a:z.string().max(120),b:z.string().max(120),
  lengthAMm:z.number(),lengthBMm:z.number(),mismatchMm:z.number(),gathered:z.boolean(),ok:z.boolean()
})
export const diagnostics=z.strictObject({
  valid:z.boolean(),errors:z.array(z.string().max(300)).max(64),warnings:z.array(z.string().max(300)).max(128),
  panels:z.array(panelInfo).max(64),seams:z.array(seamInfo).max(1024),pins:z.int(),tacks:z.int(),
  mesh:z.strictObject({vertices:z.int(),triangles:z.int()}).optional()
})

export const commands={
  humanoit_list_blocks:{
    description:'List built-in parametric garment blocks for MCP drafting. Each block reports its pattern kind, adjustable parameters (mm and percent ranges with defaults) and panel/seam counts. Use the returned id and parameters with humanoit_draft_garment. Requires control.',
    inputSchema:z.strictObject({}),
    outputSchema:z.strictObject({blocks:z.array(z.strictObject({
      id,name:z.string().max(80),description:z.string().max(400),kind:patternKind,
      parameters:z.array(parameter).max(24),panels:z.int(),seams:z.int()
    })).max(32)}),
    readOnly:true
  },
  humanoit_draft_garment:{
    description:'Generate a ready-to-sew pattern from a parametric block without editing the outfit. Draft coordinates are millimetres, X centred on each panel, Y down; seams reference panel edges starting at 0. Returns the pattern plus diagnostics (seam length mismatches, warnings and a live mesh check). Pass the result to humanoit_set_pattern to create the editable worn layer, then humanoit_bake_garment to drape it. Requires control.',
    inputSchema:z.strictObject({
      block:id,params,
      name:garmentName.optional(),
      fabric:fabric.optional(),color:color.optional(),baseCoverage:baseCoverage.optional()
    }),
    outputSchema:z.strictObject({
      block:id,name:garmentName,kind:patternKind,pattern,diagnostics,
      fabric:fabric.optional(),color:color.optional(),baseCoverage:baseCoverage.optional()
    }),
    readOnly:true
  },
  humanoit_validate_pattern:{
    description:'Validate a sewn pattern without editing the outfit. Supply either a complete pattern or a block id with optional params. Returns validation errors, seam length comparisons in millimetres, per-panel area and perimeter, and a live mesh check when the pattern is valid. Requires control.',
    inputSchema:z.strictObject({pattern:pattern.optional(),block:id.optional(),params})
      .refine(a=>!!a.pattern!==!!a.block,'Supply either pattern or block, not both.'),
    outputSchema:z.strictObject({diagnostics}),
    readOnly:true
  }
}
