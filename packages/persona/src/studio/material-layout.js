// Slot IDs are also project keys. Binding names go into the materials.json
// descriptor used by texture export, independently of the displayed labels.
export const levels=[...Array.from({length:5},(_,i)=>'LOD'+i),'LOD5to7']
export const slotTitle={
  ...Object.fromEntries(levels.map((id,i)=>[id,'Face · LOD '+(i===5?'5–7':i)])),
  EyeLeft:'Left eye',EyeRight:'Right eye',EyeShell:'Eye shell',LacrimalFluid:'Tear film',
  Teeth:'Teeth',Eyelashes:'Eyelashes',EyelashesHiLods:'Eyelashes · high LOD',Body:'Body'
}
export const slotKeys=Object.keys(slotTitle)

const meshes={
  EyeLeft:'eyeLeft',EyeRight:'eyeRight',EyeShell:'eyeshell',LacrimalFluid:'eyeEdge',
  Eyelashes:'eyelashes',EyelashesHiLods:'eyelashes_HiLOD',Body:'body'
}
function binding(key){
  if(key==='Teeth')return key
  const mesh=meshes[key]??(key==='LOD0'?'head':'head_'+key.replace('to',''))
  return mesh+'_shader_shader'
}

// A face has one skin at a time. The shell outlives the tear film by one
// level, and the two eyelash meshes never appear together.
function visible(key,i){
  if(levels.includes(key))return levels[i]===key
  switch(key){
    case 'EyeShell':return i<5
    case 'LacrimalFluid':return i<4
    case 'Eyelashes':return i<2
    case 'EyelashesHiLods':return i>=2&&i<4
    default:return true
  }
}
export const catalog=Object.fromEntries(slotKeys.map(key=>[key,{
  slot:binding(key),
  material:'Humanoit/'+(key==='Teeth'?'Enamel and gums':slotTitle[key]),
  levels:levels.filter((_,i)=>visible(key,i))
}]))
