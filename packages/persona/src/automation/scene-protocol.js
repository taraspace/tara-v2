import {z} from 'zod'

const color=z.string().regex(/^#[0-9a-fA-F]{6}$/)
const angle=z.number().min(-180).max(180)
const percent=z.number().min(0).max(200)
const degrees=z.number().min(-30).max(90)
const pointLight=z.strictObject({
  power:z.number().min(0).max(20).describe('Intensity in candela. 0 removes the light.'),
  x:z.number().min(-300).max(300),y:z.number().min(-100).max(350),z:z.number().min(-300).max(300),
  color:color.optional()
})
const mood=z.enum(['nocturne','daylight','sand','graphite','softbox'])
const focus=z.enum(['full','far','head','eyes','mouth','torso','hips','handPair','hands','legs','feet'])
const viewAngle=z.enum(['front','threeQuarter','45','left','right','back','top','bottom'])
const projection=z.enum(['perspective','orthographic'])
const scene=z.strictObject({
  mood:mood,backdrop:color.nullable(),lightAngle:angle,keyElevation:degrees.nullable(),
  keyPower:percent,fillPower:percent,edgePower:percent,ambientPower:percent,keyShadow:z.number().min(0).max(100),
  rimIndependent:z.boolean(),rimPower:percent,rimAngle:angle,rimElevation:degrees.nullable(),rimColor:color.nullable(),
  fillSpot:z.boolean(),fillAngle:angle,fillElevation:degrees.nullable(),fillColor:color.nullable(),
  pointLights:z.array(pointLight).max(2),shade:z.string().max(24)
})

export const commands={
  humanoit_get_scene:{
    description:'Read the live scene: lighting mood, backdrop colour, key/fill/rim/ambient powers, key elevation and rotation, shadow strength, rim and fill overrides, optional point lights and shading. Requires control.',
    inputSchema:z.strictObject({}),outputSchema:scene,readOnly:true
  },
  humanoit_set_scene:{
    description:'Edit the live scene lighting and backdrop in one undoable edit. Set mood to nocturne, daylight, sand, graphite or softbox; backdrop to a #RRGGBB solid colour or null for the mood gradient; lightAngle/keyElevation for direction; keyPower/fillPower/edgePower/ambientPower 0-200 %; keyShadow 0-100 %; rimIndependent/rimPower/rimAngle/rimElevation/rimColor and fillSpot/fillAngle/fillElevation/fillColor for custom lamps; pointLights for up to two extra point lights. Omitted fields keep their current values. Requires control.',
    inputSchema:scene.partial().omit({shade:true}),
    outputSchema:scene
  },
  humanoit_set_camera:{
    description:'Move the live editor camera: focus the character region, choose an angle, optionally switch perspective/orthographic projection. This changes the editor view, not a capture. Requires control.',
    inputSchema:z.strictObject({focus,angle:viewAngle,projection:projection.optional(),
      side:z.enum(['left','right','both']).default('both')}),
    outputSchema:z.strictObject({focus,angle:viewAngle,projection,ortho:z.boolean()})
  },
  humanoit_set_motion:{
    description:'Control motion playback: play toggles play/pause, pause pauses, stop stops and restores the fitting pose, seek jumps to a time in seconds, turntable toggles the viewport spin. Requires control.',
    inputSchema:z.strictObject({action:z.enum(['play','pause','stop','seek','turntable']),
      time:z.number().min(0).max(3600).optional()}),
    outputSchema:z.strictObject({action:z.enum(['play','pause','stop','seek','turntable']),playing:z.boolean(),
      time:z.number().nullable(),spinning:z.boolean()})
  }
}
