// A revision identifies the exact UTF-8 manifest by byte length and digest.
// Stable routes let a newer editor request data with an existing Companion.
import files from './pack-files.json' with {type:'json'}
import accessories from './accessory-catalog.json' with {type:'json'}

export const libraryProtocol=1
export const libraryRoute='/api/humanoit/packages/library'
export const libraryStatusRoute=libraryRoute+'/status'
export const contentOrigin='https://humanoit.dev/library/'
// Version 1 was import-only. Its manifests remain readable by earlier
// editors, but neither the source cage nor the study maps are published.
export const bindingKey='Addons/footsie2/binding.json'
export const localFeet=[{
  id:'footsie2',title:'Footsie 2 · Standing study',
  revision:'1364-780080f470f904bf0156b16cf62b3a446bd91c81e4a144ec5053b63f4aa2e582'
},{
  id:'footsie2-profile',title:'Footsie 2 · Fitted identity',
  revision:'355-7955d663916e209bb8a0ae364e7b0ad2cb330c7bae7e90b0c4e5631ee7608aef'
}].map(item=>{
  const keys=Object.keys(files).filter(key=>key!==bindingKey&&files[key].group===item.id).sort()
  return {...item,keys,version:1,distributable:false,bytes:keys.reduce((n,key)=>n+files[key].bytes,0)}
})
const footPackages=[{
  id:'footsie2',title:'Footsie 2 · Standing study',
  revision:'900-4b00e9a6dcc0dbcd8b58a426c45b2200eac964c3861d2b35d06e89e14381ab43',dependencies:['character'],
  use:'Foot anatomy, pressure pads and the standing motion for Feet → Test motion.',
  keys:['anatomy.json','anatomy.bin','coupling.json','coupling.bin','binding.json',
    'take01-loop.json','take01-loop.bin','toe-support.json','toe-support.bin'].map(name=>'Addons/footsie2/'+name)
},{
  id:'footsie2-profile',title:'Footsie 2 · Fitted identity',
  revision:'355-cc5df7b208a80e311c249a24e93faa5dbde2d249aaa0d051109dc19cbb5e24b7',dependencies:['character','footsie2'],
  use:'Fourth foot preset with fitted shape and skin detail. Requires the standing study.',
  keys:['identity.json','residual.bin','complexion.bin'].map(name=>'Addons/footsie2-profile/'+name)
}].map(item=>({...item,version:2,kind:'feet',publisher:'Humanoit',
  starter:true,distributable:true,source:contentOrigin,
  license:'Humanoit content terms',terms:'./licenses/index.html#library'
}))
export const contentItems=[{
  id:'porcelain',version:1,kind:'skin',title:'Soft Porcelain',publisher:'Humanoit',
  revision:'352-b6ee93e729b81ed55b88fc9f5599908c621bd523b036131b0ee9b46eaa04cfa6',
  dependencies:['character'],starter:true,distributable:true,
  terms:'./licenses/index.html#porcelain',license:'MIT',source:contentOrigin,
  use:'Color, roughness and bump maps for Style → Skin.',
  keys:['color','gray','normal'].map(name=>'Addons/skin/porcelain/'+name+'.png')
},{
  id:'sora-05',version:1,kind:'face',title:'Sora 05',publisher:'Humanoit',recommendedFill:'realistic',
  revision:'162-278592f2d8e9c534225df37605fc9c1d24a217d70a363bc8a896c4abd51714dd',
  dependencies:['character'],starter:true,distributable:true,
  terms:'./licenses/index.html#library',license:'Humanoit content terms',source:contentOrigin,
  use:'Editable face, complexion, lips and neck fit for Face → Shape → Face presets.',
  keys:['Addons/faces/sora-05.face']
},{
  id:'lexi',version:1,kind:'face',title:'Lexi',publisher:'Humanoit',recommendedFill:'realistic',
  revision:'159-a45b75774c74aaf172e234e88e1fc3d5d1ed36010529de506589cc4bfc5f717c',
  dependencies:['character'],starter:true,distributable:true,
  terms:'./licenses/index.html#library',license:'Humanoit content terms',source:contentOrigin,
  preview:{bytes:10635,sha256:'2eb101bd3a05113c6469bfda9435ffeb03b1306eebc4a43a29d141aeaf1eb072'},
  use:'Editable face and appearance maps for Face → Shape → Face presets.',
  keys:['Addons/faces/lexi.face']
},{
  id:'shadow-blonde',version:1,kind:'hairstyle',title:'Shadow Blonde · Layered Waves',publisher:'Humanoit',
  revision:'260-36cbfc6e572a9b5df1538591a09d6e774dac82c895196cce42721eb3c70c556c',
  dependencies:['character'],starter:true,distributable:true,
  terms:'./licenses/index.html#library',license:'Humanoit content terms',source:contentOrigin,
  use:'Editable layered waves with dark roots for Hair → Hairstyle → Library.',
  strandSha256:'e4cfa0fa964cc28c4384a9133553e5d188f32d342d74d69f188c04f16e162815',
  keys:['Addons/hairstyles/shadow-blonde.jpg','Addons/hairstyles/shadow-blonde.hair']
},...footPackages,...accessories.map(item=>({...item,kind:'accessories',dependencies:['character'],source:contentOrigin}))
].map(item=>Object.freeze({...item,route:libraryRoute,bytes:item.keys.reduce((sum,key)=>sum+files[key].bytes,0)}))
export const contentFiles=new Map([...localFeet,...contentItems].flatMap(item=>item.keys.map((key,index)=>[key,{item,index}])))
export const manifestBytes=({id,version},records)=>JSON.stringify({format:'humanoit-content-1',id,version,
  files:records.map(({bytes,sha256})=>({bytes,sha256}))})
export const contentManifest=item=>manifestBytes(item,item.keys.map(key=>files[key]))
export function manifestRecord(revision){
  const match=typeof revision==='string'&&/^([1-9][0-9]{0,4})-([a-f0-9]{64})$/.exec(revision)
  if(!match||Number(match[1])>16384)throw Error('Invalid library revision.')
  return {bytes:Number(match[1]),sha256:match[2]}
}
export const objectName=record=>'library/'+record.sha256
export const libraryItems=contentItems.filter(item=>item.distributable)
export const libraryObjects=new Map(libraryItems.flatMap(item=>[manifestRecord(item.revision),...item.keys.map(k=>files[k]),...(item.preview?[item.preview]:[])]
  .map(record=>[objectName(record),record])))
