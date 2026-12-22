import {z} from 'zod'

const id=z.string().regex(/^[A-Za-z0-9_-]{1,80}$/)
const panel=z.string().min(1).max(80)
const count=z.int().nonnegative()

export const commands={
  humanoit_inspect_sewing:{
    description:'Inspect construction of an existing project pattern. Returns directed seam lengths in mm, A/B ratios, supported components, authored pins, welded pin counts and unattached panels. Connections include active tacks. Review isolated trim and fully pinned panels before baking. Requires control and project files access.',
    inputSchema:z.strictObject({id}),
    outputSchema:z.strictObject({
      version:z.uuidv4(),id,particles:count,pinnedParticles:count,
      seams:z.array(z.strictObject({
        index:count,a:panel,b:panel,aMm:z.number(),bMm:z.number(),ratioAtoB:z.number().nullable(),
        differenceMm:z.number(),plannedSamples:count.describe('Paired samples before welding, including both ends.'),
        samples:count.describe('Distinct vertex pairs welded by this span. Disabled spans contribute zero.'),
        active:z.boolean(),gathered:z.enum(['a','b']).optional()
      })).max(1024),
      panels:z.array(z.strictObject({
        id:panel,vertices:count,pinEdges:z.array(count).max(256),pointPins:count,
        pinnedVertices:count,fullyPinned:z.boolean(),joinedTo:z.array(panel).max(63)
      })).max(64),
      components:z.array(z.strictObject({panels:z.array(panel).max(64),pinnedParticles:count})).max(64),
      isolatedPanels:z.array(panel).max(64),unsupportedPanels:z.array(panel).max(64)
    }),readOnly:true
  }
}
