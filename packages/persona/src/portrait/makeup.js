import {Color} from 'three'
import characters from './creator-character-data.json' with {type:'json'}

// Saved material records store preset names and differences from these defaults.
export const makeupTypes=Object.freeze({
  Eyes:['None','ThinLiner','SoftSmokey','FullThinLiner','CatEye','PandaSmudge','DramaticSmudge','DoubleMod','ClassicBar'],
  Blush:['None','Angled','Apple','LowSweep','HighCurve'],
  Lips:['None','Natural','Hollywood','Cupid']
})
export const makeupDefaults={
  Foundation:{bApplyFoundation:false,PresetIndex:0,Color:[0,0,0,0],Intensity:.5,Roughness:.65,Concealer:.57},
  Eyes:{Type:'None',Edge:.5,SecondaryStrength:1,PrimaryColor:[.086,.013,.004,1],SecondaryColor:[0,0,0,1],Roughness:.75,Opacity:.85,Metalness:0},
  Blush:{Type:'None',Color:[.224,.011,.02,1],Intensity:.4,Roughness:.6},
  Lips:{Type:'None',Color:[.22,.01,.008,1],Roughness:.25,Opacity:.7,Metalness:1}
}
export const makeupGroups=Object.keys(makeupDefaults)
export function maskName(group,layer){
  if(!layer)return null
  return group==='Foundation'?(layer.bApplyFoundation?'Foundation':null):layer.Type==='None'?null:layer.Type
}
export const maskList=m=>makeupGroups.map(k=>maskName(k,m?.[k])).filter(Boolean)
export const hasMakeup=m=>!!m&&makeupGroups.some(k=>maskName(k,m[k]))
export function checkedMakeup(input={}){
  if(!input||typeof input!=='object'||Array.isArray(input))throw Error('Invalid makeup document.')
  const out={}
  for(const [name,fields] of Object.entries(makeupDefaults)){
    const group=input[name]===undefined?{}:input[name]
    const valid=(ok,key)=>{if(!ok)throw Error('Invalid makeup setting · '+name+' '+key)}
    valid(group&&typeof group==='object'&&!Array.isArray(group),'layer')
    const normalized=out[name]={}
    for(const [key,reset] of Object.entries(fields)){
      const value=Object.hasOwn(group,key)?group[key]:reset
      if(Array.isArray(reset)){
        valid(Array.isArray(value)&&value.length===4&&value.every(x=>Number.isFinite(x)&&x>=0&&x<=1),key)
        normalized[key]=value.slice()
        continue
      }
      if(key==='Type')valid(makeupTypes[name].includes(value),key)
      else if(key==='PresetIndex')valid(Number.isInteger(value)&&value>=-1&&value<35,key)
      else if(key==='bApplyFoundation')valid(typeof value==='boolean',key)
      else valid(Number.isFinite(value)&&value>=0&&value<=1,key)
      normalized[key]=value
    }
  }
  return out
}
// ShiftFoundationColor works in *linear* RGB. At constant hue the HSV
// saturation shift is a uniform interpolation around the maximum channel.
export function shiftFoundation(rgb,index,saturation=.1,value=.1){
  if(index===-1)return [...rgb.slice(0,3),1]
  const max=Math.max(...rgb.slice(0,3)),min=Math.min(...rgb.slice(0,3)),delta=max-min
  const scale=1+value*(2-index%7)
  const chroma=delta+max*saturation*(1-Math.floor(index/7))
  const shifted=rgb.slice(0,3).map((v,k)=>{
    const weight=delta?(max-v)/delta:(k===0?0:1)
    return Math.max(0,Math.min(1,(max-chroma*weight)*scale))
  })
  return [...shifted,1]
}
export const skinLinear=look=>new Color(look.skin).toArray()
export function namedMakeup(preset){
  const c=characters[String(preset).replace(/^ue:/,'')]
  if(!c)return null
  const m=checkedMakeup(c.MakeupSettings)
  return m
}
export function makeupFor(look){
  const m=look.creatorMakeup??checkedMakeup()
  const foundation=m.Foundation
  if(foundation.PresetIndex===-1||foundation.Color[3]!==0&&(!look.makeupBase||look.makeupBase===look.skin))return m
  return {...m,Foundation:{...foundation,Color:shiftFoundation(skinLinear(look),foundation.PresetIndex)}}
}
