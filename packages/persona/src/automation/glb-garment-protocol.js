import {z} from 'zod'

export const maxBytes=128_000_000
const maxEncoded=Math.ceil(maxBytes/3)*4
const slot=z.enum(['outer','bottom','head'])
const fit=z.enum(['auto','anchor'])
const name=z.string().min(1).max(80)
const offset=z.int().min(0).max(maxEncoded)
const chunk=z.strictObject({
  offset,data:z.string().min(1).max(49152).regex(/^[A-Za-z0-9+/]+={0,2}$/),final:z.boolean()
})

export const commands={
  humanoit_import_glb_garment:{
    description:'Import one embedded GLB 2.0 garment onto the current MetaHuman using the same fit action as the editor. No paths. Send base64 file bytes in consecutive chunks up to 49152 characters, starting at offset 0 and continuing at nextOffset until final. Limit 128 MB and 8192 chunks. Only the final chunk fits and commits the garment. During upload, mesh counts are zero. Requires control. Undoable.',
    inputSchema:z.strictObject({
      slot:slot.default('outer'),fit:fit.default('auto'),name:name.optional(),chunk
    }),
    outputSchema:z.strictObject({
      meshes:z.int().nonnegative(),vertices:z.int().nonnegative(),slot,fit,name,
      info:z.string().max(180),version:z.uuidv4().optional(),nextOffset:offset.optional()
    })
  }
}
