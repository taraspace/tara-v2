// Publisher paths and file hashes only. The same plan drives Companion, local
// development and the browser review. Never accept a URL or path from the UI.
import pins from './character-pins.json' with {type:'json'}
import files from './pack-files.json' with {type:'json'}

export const characterBase='/api/humanoit/packages/character'
export const characterRoute=id=>characterBase+'/'+id
export const sourceHost='https://cdn.unrealengine.com/dependencies'
export const revision=pins.revision
export const sourceManifest='https://github.com/UnrealEngine/UnrealEngine/blob/'+revision+'/Engine/Build/Commit.gitdeps.xml'
const labels={
  body:['Body model','Prepare the body mesh, bone weights and shape controls from body DNA.'],
  head:['Face model','Build the neutral head, expressions and surface detail. Requires Python with NumPy.'],
  rig:['Rig and fitting','Build skinning and fitting data. Requires Python with NumPy.'],
  dna:['DNA and posing','Prepare DNA templates and posing data. Requires Python with NumPy.'],
  maps:['Skin shading','Bake occlusion and skin detail locally from the body model.']
}
export const generatedKeys=new Map()
export const characterPackages={}
for(const [id,[title,use]] of Object.entries(labels)){
  const spec=pins.groups[id]
  if(!spec)continue
  const sources=spec.inputs.map(name=>({name,...pins.inputs[name]}))
  const packs=new Map(sources.map(s=>[s.pack,s.compressed]))
  for(const key of spec.outputs){
    if(!Object.hasOwn(files,key)||generatedKeys.has(key))throw Error('Invalid character package output '+key)
    generatedKeys.set(key,id)
  }
  characterPackages[id]=Object.freeze({id,title,use,publisher:'Epic Games',license:'Unreal Engine EULA · 5.9',
    terms:'./licenses/Unreal-Engine.txt',url:sourceHost,route:characterRoute(id),sources,outputs:spec.outputs,
    bytes:[...packs.values()].reduce((a,b)=>a+b,0),revision:'ue59-v2-'+id+'-'+(spec.digest??revision)})
}
Object.freeze(characterPackages)
export const characterRoutes=new Map([[characterBase,['GET']],
  ...Object.values(characterPackages).map(item=>[item.route,['POST']])])
export const managedFolder='character-5.9'

// Only the character data produced by setup is needed to open the editor.
// Prepared packs may also contain decorative previews.
export const requiredKeys=[...generatedKeys.keys()].filter(key=>files[key].group==='character')
export const missingCharacter=present=>{
  const seen=new Set(present)
  return requiredKeys.filter(key=>!seen.has(key))
}
export function characterInstallSize(items){
  const packs=new Map(items.flatMap(item=>item.sources.map(s=>[s.pack,s.compressed])))
  return [...packs.values()].reduce((a,b)=>a+b,0)
}
