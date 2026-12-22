// MetaHuman tools the Tara body does not have yet. They stay listed, switched off,
// so the editor shows what is still to come.
import {button,div,note,section} from './ui.js'

const working={Body:['Params','Measure'],Face:['Shape','Expression'],Style:['Skin','Scene'],Clothing:['Outfit'],Hair:['Hairstyle'],Pose:['Preview','Motion','Skeleton']}

export const taraPending=(ctx,tab=ctx.tab,sub=ctx.sub)=>ctx.s.engine==='tara'&&!working[tab]?.includes(sub)

const hands={Shape:['Hand identity','Hand surface','Knuckles and tendons','Skin tone and texture','Veins','Overall size','Nails','Wrist','Palm','Thumb','Index','Middle','Ring','Little'],
  Pose:['Gesture','Grip','Precision pinch','Spread','Cup palm','Thumb opposition','Wrist flexion','Radial tilt','Finger joints'],
  Measure:['Hand dimensions','Fingers','Joint and shaft widths','Show guide']}
const dynamics=['Body','Legs','Both feet','Hands']

const controls={
  Body:{
    Sculpt:['Humanoit sculpt','Upper body','Torso','Lower body','Body profile','Neck profile','Landmark offsets'],
    Blend:['Blend region','Markers','Symmetry','Body delta','Start blend'],
    },
  Face:{
    Precision:['Mask alignment','Guides','Region','Lock outline','Recenter','Show gaps','Compare variations','Eye presets','Gaze and motion'],
    Transform:['Move','Rotate','Scale','Position','Pitch, yaw, roll','Head scale','Symmetry','Markers','Align neck to body'],
    Sculpt:['Creator sculpt','Add marker','Pin point','Smoothing','PCA threshold','Stabilize neighbours','Head scale','Symmetry'],
    Blend:['Blend mode','Proportions','Features','Head parameters','Symmetry','Markers'],
    Features:['Smile style','Show teeth','Jaw open','Gum exposure','Teeth material','Dental identity','Bite and wear','Eyelashes'],
    Measure:['Head width','Forehead to chin','Cheekbone span','Jaw width','Eye distances','Eye width']},
  Eyes:{
    Iris:['Iris color','Inner pigment','Iris size','Pupil size','Limbal ring','Iris rotation','Radial fibres','Crypt depth','Iris texture'],
    Optics:['Iris depth','Wetness','Sclera','Veins','Vessel reach'],
    Shape:['Lid presets','Globe spacing','Globe height','Globe depth','Upper lid lift','Lower lid lift','Crease','Upper lid hood','Under-eye volume','Eyelashes'],
    Motion:['Follow cursor','Idle gaze','World target','Blink','Widen eyes','Squint','Look left and right','Look down and up'],
    Presets:['Procedural pairs','Creator pairs','My eye presets']},
  Hair:{
    'Brows & lashes':['Brow density','Brow length','Brow softness','Lash length','Thickness','Curl','Clumping','Melanin','Redness']},
  Hands:hands,
  Feet:{
    Shape:['Foot identity','Quick shapes','Toe outline','Resting toes','Overall size','Proportions','Toe gaps','Toe springs','Nails','Ankle','Sole'],
    Pose:['Curl toes','Splay toes','Lift toes','Ankle','Sole','Lift left or right','Contact softness'],
    Measure:['Foot dimensions','Toe lengths','Show guide']},
  Style:{
    Makeup:['Default makeup','Foundation','Eyes','Blush','Lips'],
    Materials:['Brows','Lips','Nails','Iris, pupil and cornea'],
    Textures:['Texture maps','Material slots','Choose image','DirectX normal maps','Export material maps']},
  Clothing:{Library:['Add garment','Garment or 2D block','Fit GLB','Jewelry','Saved outfits','Recent outfits']},
  Pose:{
    Posture:['Pelvis and lower back','Rib cage','Neck and head','Clear posture offsets'],
    Rigging:['Build a local rig','Joints only','Joints and shapes','Export with expressions']},
  Dynamics:{
    Load:[...dynamics,'Applied load','Support plane','Contact overrides'],
    Ring:[...dynamics,'Compression ring','Show ring','Drag on the body'],
    Probe:[...dynamics,'Pressure probe','Show probe','Redistribute volume'],
    Material:[...dynamics,'Response','Regional softness','Finger contact','Stocking compression']},
  Animation:{
    Library:['Motion capture','Built in clips','Loop','Playback settings','Keep this frame'],
    Voice:['MetaHuman Animator','Upload and bake voice'],
    Contacts:['Contact timeline','Contact overrides','Keep one foot grounded','Solve full clip'],
    Bake:['Body motion cache','Keep one foot grounded','Loop']}}

function list(names){
  const row=div('',...names.map(name=>{
    const item=button(name,null,'','secondary small',name+': not compatible with the Tara body yet')
    item.disabled=true
    return item
  }))
  row.style.cssText='display:flex;flex-wrap:wrap;gap:6px'
  return row
}

export function taraPendingPanel(ctx){
  return div('',note('Not compatible with the Tara body yet. These work on the MetaHuman body.'),
    section(ctx,ctx.sub,list(controls[ctx.tab]?.[ctx.sub]??[]),true,null,'pending'))
}

export function taraPendingHair(ctx){
  return section(ctx,'Not compatible yet',
    [note('These MetaHuman hair tools do not work on the Tara body yet.'),
      list(['Library','Generate','Import','Recent hairstyles','Workspace hairstyles'])],false,null,'pending')
}

export function taraPendingBody(ctx){
  return section(ctx,'Not compatible yet',
    [note('These MetaHuman body controls do not work on the Tara body yet.'),
      list(['Proportions','Local contours','Muscle definition','Regional identity','Pins and pinned ranges','Fit presets','Torso and breasts'])],false,null,'pending')
}
