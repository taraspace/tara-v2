import {z} from 'zod'

const perfReport=z.record(z.string(),z.unknown())
const quality=z.enum(['draft','balanced','full'])

export const commands={
  humanoit_get_perf:{
    description:'Read editor performance: rolling draw/evaluate/render statistics, renderer info (pixel ratio, draw calls, triangles, textures), and a short synchronous render benchmark (frames rendered, ms per frame, FPS). Read-only. Requires control.',
    inputSchema:z.strictObject({frames:z.int().min(1).max(120).default(20).describe('Number of render frames to time.')}),
    outputSchema:z.strictObject({
      stats:perfReport,
      renderer:z.strictObject({pixelRatio:z.number(),devicePixelRatio:z.number(),drawCalls:z.int(),triangles:z.int(),
        geometries:z.int(),textures:z.int(),shadows:z.boolean(),quality:quality.optional()}),
      benchmark:z.strictObject({frames:z.int(),totalMs:z.number(),msPerFrame:z.number(),fps:z.number()})
    }),
    readOnly:true
  },
  humanoit_set_performance:{
    description:'Tune editor rendering performance without editing the character. pixelRatio 0.5-2 (lower = faster on HiDPI), shadows on/off, quality draft/balanced/full (draft disables expensive post-processing), adaptive enables dynamic resolution targeting 30 FPS. Requires control.',
    inputSchema:z.strictObject({
      pixelRatio:z.number().min(.5).max(2).optional(),
      shadows:z.boolean().optional(),
      quality:quality.optional(),
      adaptive:z.boolean().optional()
    }),
    outputSchema:z.strictObject({
      pixelRatio:z.number(),shadows:z.boolean(),quality:quality,adaptive:z.boolean()
    })
  }
}
