// Built-in order is part of the project format. Start new profiles from the
// lightest preview and serialize all flags so edits travel with the project.
const resolution={Epic:100,High:70,Medium:50}
export const profileNames=Object.keys(resolution)
function viewport(name){
  const full=name==='Epic',lit=name!=='Medium'
  return {
    bPreviewingScreenPercentage:true,PreviewScreenPercentage:resolution[name],
    bDynamicShadows:lit,bTransmissionForAllLights:lit,bSubsurfaceScattering:lit,
    bGlobalIllumination:full,bLumenGlobalIllumination:full,bLumenReflections:full,
    bTemporalAA:true,bDepthOfField:true,bTonemapper:true
  }
}
const neutralPost={
  AutoExposureMethod:'Manual',AutoExposureBias:0,AutoExposureApplyPhysicalCameraExposure:false,
  BloomIntensity:0,LensFlareIntensity:0,VignetteIntensity:0,
  BlueCorrection:0,ExpandGamut:0,ToneCurveAmount:1,
  MotionBlurAmount:0,MotionBlurMax:0,PathTracingMaxBounces:4
}
export const postLimits={
  AutoExposureBias:[-15,15],BloomIntensity:[0,8],LensFlareIntensity:[0,16],
  VignetteIntensity:[0,1],BlueCorrection:[0,1],ExpandGamut:[0,1],
  ToneCurveAmount:[0,1],MotionBlurAmount:[0,1],MotionBlurMax:[0,100],PathTracingMaxBounces:[1,128]
}
export const defaultOptics={fstop:0,focus:0}
export const opticalLimits={fstop:[0,32],focus:[0,10000]}
const clamp=(v,[a,b])=>Math.max(a,Math.min(v,b))
function factory(id){
  const name=profileNames[id]
  return {name:name??'NewProfile',flags:viewport(name??'Medium'),post:{...neutralPost},optics:{...defaultOptics}}
}
export function qualitySet(name='Epic'){
  return {selected:Math.max(0,profileNames.indexOf(name)),profiles:profileNames.map((_,i)=>factory(i))}
}
export const isBuiltIn=i=>i>=0&&i<profileNames.length
export const currentQuality=q=>q?.studio?null:q?.profiles?.[q.selected]??null
export function qualityName(name,profiles){
  let result=name,suffix=1
  while(profiles.some(p=>p.name===result))result=name+'_'+suffix++
  return result
}
export function changeProfile(q,type,value){
  const {profiles,selected}=q
  const p=profiles[selected]
  switch(type){
    case 'select':
      if(!Number.isInteger(value)||!profiles[value])throw Error('Unknown rendering profile')
      q.selected=value
      break
    case 'reset':
      if(!isBuiltIn(selected))throw Error('Choose a built-in profile to reset.')
      profiles[selected]=factory(selected)
      break
    case 'remove':
      if(isBuiltIn(selected))throw Error('Built-in profiles cannot be removed.')
      profiles.splice(selected,1)
      q.selected=0
      break
    case 'clone':case 'add':{
      const item=type==='clone'?structuredClone(p):factory(-1)
      item.name=qualityName(type==='clone'?p.name+'_Clone':item.name,profiles)
      profiles.push(item)
      q.selected=profiles.length-1
      break
    }
    case 'rename':{
      if(isBuiltIn(selected))throw Error('Built-in profile names are reserved.')
      const name=typeof value==='string'?value.trim():''
      if(!name||name.length>120)throw Error('Enter a profile name of 1 to 120 characters.')
      if(profileNames.includes(name))throw Error('Epic, High and Medium are reserved profile names.')
      p.name=name
      break
    }
    default:throw Error('Unknown profile operation')
  }
  return currentQuality(q)
}
export function verifiedQuality(q){
  if(!q||!Array.isArray(q.profiles)||q.profiles.length<3)throw Error('Invalid rendering profile list')
  const result=qualitySet()
  for(let i=0;i<q.profiles.length;i++){
    const row=q.profiles[i],dst=factory(i)
    if(!row||typeof row!=='object'||typeof row.name!=='string'||!row.name.trim()||row.name.length>2048)
      throw Error('Invalid profile name')
    if(!isBuiltIn(i)&&!profileNames.includes(row.name))dst.name=row.name
    for(const [set,limits] of [['flags',{PreviewScreenPercentage:[1,400]}],['post',postLimits],['optics',opticalLimits]]){
      for(const [key,base] of Object.entries(dst[set])){
        const raw=row[set]?.[key]
        if(raw===undefined)continue
        if(typeof raw!==typeof base||typeof raw==='number'&&!Number.isFinite(raw))throw Error('Invalid rendering option '+key)
        if(limits[key]){
          const safe=clamp(raw,limits[key])
          dst[set][key]=['PreviewScreenPercentage','PathTracingMaxBounces'].includes(key)?Math.round(safe):safe
        }else if(typeof base==='boolean')dst[set][key]=raw
      }
    }
    result.profiles[i]=dst
  }
  if(Number.isInteger(q.selected)&&result.profiles[q.selected])result.selected=q.selected
  if(q.studio===true)result.studio=true
  return result
}
export function renderDimensions(w,h,p,max,still=false){
  const requested=!still&&p?.flags.bPreviewingScreenPercentage?p.flags.PreviewScreenPercentage/100:1
  // Cap framebuffer memory when exporting oversized stills or supersampling.
  const factor=Math.min(requested,max/Math.max(1,w,h),Math.sqrt((still?24:10)*1e6/Math.max(1,w*h)))
  return [Math.max(1,Math.round(w*factor)),Math.max(1,Math.round(h*factor))]
}
