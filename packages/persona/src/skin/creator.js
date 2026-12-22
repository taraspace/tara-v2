// Preserve legacy skin settings when reopening older projects.
import presets from './creator-presets.json' with {type:'json'}
export const regionOrder=['Cheeks','Chin','Ears','Forehead','Lips','UnderEye','Nose','Scalp']
export const regionUI=['Scalp','Forehead','Nose','UnderEye','Cheeks','Lips','Chin','Ears']
export const freckleMasks=['None','Type1','Type2','Type3']
const numFaces=153 // Historical range in saved projects.
export const nailDefaults={TintColor:[.083333,0,.004665,1],TintIntensity:0,Metallic:0,Roughness:.5}
const defaults={U:.5,V:.5,BodyTextureIndex:0,FaceTextureIndex:0,Roughness:1.06,
  PalmLightness:.75,PalmTint:.5,PalmCavityDarkness:.15}
for(const nail of ['Fingernail','Toenail'])for(const [key,v] of Object.entries(nailDefaults))defaults[nail+key]=v
export const accentDefault={Redness:.5,Saturation:.5,Lightness:.5}
export const skinLimits={Roughness:[.85,1.15],FaceTextureIndex:[0,numFaces-1],BodyTextureIndex:[0,8],PalmCavityDarkness:[0,.5]}
const freckles={Mask:'None',Density:.5,Strength:.2,Saturation:.6,ToneShift:.65}
const valid=v=>v&&typeof v==='object'&&!Array.isArray(v)
function checked(group={},defs){
  if(!valid(group))throw Error('Invalid Creator skin group')
  const result={}
  for(const [name,base] of Object.entries(defs)){
    const v=Object.hasOwn(group,name)?group[name]:base
    const [lo,hi]=skinLimits[name]||[0,1]
    const ok=Array.isArray(base)?Array.isArray(v)&&v.length===4&&v.every(x=>Number.isFinite(x)&&x>=0&&x<=1):
      name==='Mask'?freckleMasks.includes(v):Number.isFinite(v)&&lo<=v&&v<=hi&&(!name.endsWith('Index')||Number.isInteger(v))
    if(!ok)throw Error('Invalid Creator skin field · '+name)
    result[name]=Array.isArray(v)?v.slice():v
  }
  return result
}
export function checkedSkin(value={}){
  if(!valid(value)||value.Accents!==undefined&&!valid(value.Accents))throw Error('Invalid Creator skin settings')
  const {Skin,Freckles,Accents={},resolution=1024}=value
  if(resolution!==1024&&resolution!==2048)throw Error('Unknown body map resolution.')
  return {Skin:checked(Skin,defaults),Freckles:checked(Freckles,freckles),
    Accents:Object.fromEntries(regionOrder.map(key=>[key,checked(Accents[key],accentDefault)])),resolution}
}
export function namedSkin(key){
  const src=presets[String(key).replace(/^ue:/,'')]
  return src?checkedSkin(src):null
}
export const skinFor=(look,id)=>look.creatorSkin||namedSkin(id)||checkedSkin()
export const creatorOn=look=>look?.skinSource==='creator'&&!!look.creatorSkin
