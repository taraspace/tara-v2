import {nativeTiles,nativeFootMap} from '../character/direct.js'
import {footsiePreset} from '../content/starter.js'
import {fillPipelines,setPipelineValues} from '../studio/preview-pipelines.js'
import {applyFeet,validateFeet} from '../extremities/foot-presets.js'
import {installFootResidual} from '../extremities/foot-residual.js'
import {installFootComplexion} from '../extremities/foot-complexion.js'
import {footsieBytes,footsieJSON,footBinding} from '../platform/footsie.js'

let profile,loaded
export const currentFootProfile=()=>loaded
export function usesFootProfile(s){
  return ['left','right'].some(side=>(s.digits?.[side]?.footResidual??s.digits?.footResidual)>0||
    s.look?.footDetail?.[side]?.studySkin>0)
}

// Load fitted surface data once, on first use. A missing package must
// leave saved measurements intact and other identities fully usable.
export function loadFootProfile(){
  return profile??=read().catch(error=>{profile=null;throw error})
}
async function read(){
  const identity=validateFeet(await footsieJSON('identity.json'))
  const [residual,complexion,fit]=await Promise.all([
    footsieBytes('residual.bin'),nativeTiles?nativeFootMap():footsieBytes('complexion.bin'),footBinding()
  ])
  installFootComplexion(complexion,nativeTiles?2048:1024)
  installFootResidual(residual,fit)
  for(const side of ['left','right']){
    const d=identity[side].digits
    d.padResponse??=100
    d.toeSpring??=100
    d.toeBaseFullness=61
    d.littleToeCurve=100
    // The native nail fold and contact shader both contribute to the
    // same crease. Use a shallow fold and leave the darker rim to contact.
    Object.assign(d,{toePlateTint:47,toePlateFold:-48,toePlateContact:24})
    if(identity[side].detail)Object.assign(identity[side].detail,{
      tipWarmth:46,knuckleWarmth:19,roughness:56,tendon:49,tendonLight:54,
      veins:39,toeOcclusion:34,nailOcclusion:12
    })
  }
  loaded={...footsiePreset,identity}
  return loaded
}

// Only a new study owns the lighting and complexion. Applying the library
// item to an existing character must keep their skin and scene settings.
export async function footsieStudy(state){
  const {identity}=await loadFootProfile()
  applyFeet(state,identity)
  state.name='Footsie 2'
  state.pose='relaxed'
  Object.assign(state.look,{
    shade:'studio',renderStyle:'realistic',skin:'#f0d9d7',skinLibrary:'porcelain',skinSaturation:72,
    skinTileTint:0,skinBodyDefinition:31,skinSpecular:62,skinRoughness:39,skinOil:38,skinGloss:47,
    skinScatter:76,skinMottle:42,skinBlood:24,skinIndirectAO:70,nailTint:38,nailColor:'#e4bbb8',
    light:'nocturne',exposure:-.68,lightAngle:-32,keyPower:151,fillPower:16,ambientPower:12,edgePower:17,
    keyElevation:24,keyShadow:94,backdrop:'#201e20',floor:true
  })
  const pipeline=fillPipelines.find(p=>p.id==='realistic')
  // Retain scene azimuth on the study. The generic portrait toggle
  // intentionally follows a more frontal key for full-body editing.
  setPipelineValues(state.look,pipeline,{...pipeline.preset.settings,portrait:false,
    reflections:148,microrelief:62,nailWindow:24,diffusion:53,matteFloor:true})
  state.viewpoint={crop:'feet',side:'both',target:[-.01,.089,.106],position:[-.205,.967,.973]}
  return state
}
