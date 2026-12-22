import {graph,surfaces} from './eye-materials.js'
export {graph}
const names={EyeShell:'M_eye_occlusion_unified',LacrimalFluid:'M_eye_lacrimal_fluid_unified'}
export function eyeGraph(key,source){
  const name=names[key]
  if(!name||!source)return
  if(source.parent!==surfaces[key].parent&&!source.parent.endsWith('/'+name+'.'+name))return
  return key==='EyeShell'?graph.shell:graph.tear
}
export const graphParameters=(key,source)=>{
  const defaults=eyeGraph(key,source)
  if(!defaults)return []
  return Object.keys(source.parameters).filter(k=>Object.hasOwn(defaults,k)&&
    typeof source.parameters[k]===typeof defaults[k]&&k!=='Metallic')
}
export function parameters(key,source,edits){
  const p={...eyeGraph(key,source)}
  for(const name of graphParameters(key,source))p[name]=source.parameters[name]
  if(edits)for(const name of Object.keys(edits))if(typeof p[name]==='number')p[name]=edits[name]
  return p
}
export function graphFields(key,source){
  const defaults=eyeGraph(key,source)
  if(!defaults)return []
  const p=parameters(key,source)
  return Object.entries(p).filter(([k,v])=>typeof v==='number'&&k!=='Metallic').map(([id,value])=>({
    id,label:id.replace(/([a-z])([A-Z])/g,'$1 $2').replace('_',' '),step:id==='Opacity'?.001:.01,
    min:id==='DepthOffset'?-1:0,max:1,unit:id==='DepthOffset'?' cm':'',default:value
  }))
}
// Match the shader's edge distances in UV space (outer, top, inner, bottom).
export function ramps(values){
  const radius=[],hardness=[]
  for(const mask of graph.masks)for(const channel of mask){
    radius.push(values[channel+'_Radius'])
    hardness.push(values[channel+'_Hardness'])
  }
  return {radius,hardness}
}
