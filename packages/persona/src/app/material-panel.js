import {catalog,levels,slotKeys,slotFile,slotTitle,materialFiles,newSlotSet,localMaterial,resolveInstance,materialDocument,readMaterialDocument,allowRough,allowMetal,allowSpec} from '../studio/material-slots.js'
import {readInstance,materialFileLimit} from '../studio/material-instance.js'
import {graphFields} from '../portrait/eye-graph.js'
import {surfaces} from '../portrait/eye-materials.js'
import {getAsset,saveAsset} from './storage.js'
import {attr,h,button,choose,component,div,download,info,readFile,row,section,select,slug,span,toggle,tool} from './ui.js'
import './material-panel.css'

const settings=s=>s.look.creatorMaterials??=newSlotSet()
const current=(s,key)=>s.look.creatorMaterials?.items[key]
const setKey=(ctx,key)=>{ctx.materialKey=key;ctx.panel(true)}
function bind(s,key,item,file){
  const m=settings(s)
  m.items[key]=item
  if(levels.includes(key))m.lod=key
  if(file)s.attachments[slotFile(key)]=file
  else delete s.attachments[slotFile(key)]
}
async function load(ctx,key){
  const file=await readFile('.uasset,.json')
  if(!file)return
  return ctx.task('Opening material…',async()=>{
    if(file.size>materialFileLimit)throw Error('Choose a material smaller than 32 MB.')
    const s=ctx.snapshot(),bytes=new Uint8Array(await file.arrayBuffer())
    let item,source
    if(/\.uasset$/i.test(file.name)){
      const data=readInstance(bytes)
      item=resolveInstance(key,data).item
      source=await saveAsset(bytes,file.name,{format:'ue-material'})
    }else{
      if(bytes.length>2000000)throw Error('Choose a material JSON file smaller than 2 MB.')
      item=readMaterialDocument(JSON.parse(new TextDecoder().decode(bytes)))
    }
    bind(s,key,item,source)
    s.look.shade='studio'
    settings(s).enabled=true
    await ctx.replace(s,{id:ctx.saveId,fit:false,keep:true})
    ctx.notify('Loaded '+item.name)
  })
}
function sourcePanel(ctx,key,item){
  const {source}=item
  if(!source)return
  const {used}=resolveInstance(key,source)
  const file=ctx.s.attachments[slotFile(key)]
  const summary=div('slot-source',span('slot-asset',source.asset),info(source.parent))
  const values=Object.entries(source.parameters)
  const maps=Object.entries(source.textures)
  summary.append(info(used.length+' of '+values.length+' values mapped. '+maps.length+' texture references. '+
    (graphFields(key,source).length?'Uses the fitted eye surface and local shader.':'Other Unreal graphs and external textures need a separate bake.')))
  const fmt=v=>typeof v==='number'?String(+v.toFixed(5)):v
  const format=v=>Array.isArray(v)?v.map(fmt).join(', '):fmt(v)??'None'
  function table(name,items){
    if(!items.length)return
    summary.append(h('details','slot-params',h('summary','',name+' · '+items.length),
      items.map(([k,v])=>div('slot-value',span('',k),span('',format(v))))))
  }
  table('Mapped at import',values.filter(([k])=>used.includes(k)))
  table('Stored only',values.filter(([k])=>!used.includes(k)))
  table('Referenced textures',maps)
  if(file)summary.append(button('Save original .uasset',()=>ctx.task('Reading original file…',async()=>{
    download(await getAsset(file.id),file.name)
  }),'Download','link'))
  const local=source.parent===surfaces[key]?.parent
  return section(ctx,local?'Humanoit source':'Unreal source',[summary],true)
}
function editInstance(ctx,key,item){
  const get=s=>current(s,key)
  const change=(write,phase='commit',panel=false)=>ctx.edit(s=>write(get(s)),phase,{panel})
  const box=attr(h('input','pg-input'),{'aria-label':'Material name',maxLength:160})
  box.value=item.name
  box.onchange=()=>{
    const value=box.value.trim()||get(ctx.s).name
    box.value=value
    change(x=>x.name=value)
  }
  const tint=attr(h('input'),{type:'color','aria-label':'Material color'})
  const hex=attr(h('input','pg-input slot-hex'),{'aria-label':'Material hex',maxLength:7,spellcheck:false})
  tint.oninput=()=>change(x=>x.color=tint.value,'drag')
  tint.onchange=()=>change(x=>x.color=tint.value,'end')
  hex.onchange=()=>{
    const value='#'+hex.value.trim().replace(/^#/,'').toLowerCase()
    if(/^#[0-9a-f]{6}$/.test(value))change(x=>x.color=value)
    else hex.value=get(ctx.s).color||''
  }
  for(const input of [box,hex])input.onkeydown=e=>{
    if(e.key==='Escape')input.value=input===box?get(ctx.s).name:get(ctx.s).color||''
    if(e.key==='Escape'||e.key==='Enter'){e.preventDefault();e.stopPropagation();input.blur()}
  }
  const swatch=h('label','slot-swatch',tint)
  const clear=tool('X','Remove material tint',()=>change(x=>delete x.color,'commit',true))
  ctx.watch(()=>{
    const value=get(ctx.s)?.color
    swatch.style.backgroundColor=value||'transparent'
    clear.disabled=!value
    tint.value=value||'#ffffff'
    if(document.activeElement!==hex)hex.value=value||''
    hex.placeholder='Original'
  })
  const slider=(id,label,def,max=1)=>component(ctx,{id,label,min:0,max,step:.01,default:def},get)
  const fields=[row('Name',box),row('Color',div('slot-tint',swatch,hex,clear)),
    slider('strength','Strength',1)]
  if(allowRough(key))fields.push(slider('roughness','Roughness',.5))
  if(allowMetal(key))fields.push(slider('metal','Metallic',0))
  if(allowSpec(key))fields.push(slider('specular','Specular',.5))
  if(item.roughGain!==undefined)fields.push(slider('roughGain','Roughness gain',1,4))
  if(item.specGain!==undefined)fields.push(slider('specGain','Specular gain',1,4))
  function copy(keys){
    ctx.edit(s=>{
      const file=s.attachments[slotFile(key)],lod=settings(s).lod
      keys.filter(k=>k!==key).forEach(k=>bind(s,k,structuredClone(get(s)),file&&{...file}))
      settings(s).lod=lod
    },'commit',{panel:true})
  }
  if(levels.includes(key))fields.push(button('Copy to all face levels',()=>copy(levels),'Copy','link'))
  for(const pair of [['EyeLeft','EyeRight'],['Eyelashes','EyelashesHiLods']]){
    if(pair.includes(key))fields.push(button('Copy to '+slotTitle[pair.find(x=>x!==key)].toLowerCase(),()=>copy(pair),'Copy','link'))
  }
  fields.push(div('split',
    button('Save material',()=>download(JSON.stringify(materialDocument(get(ctx.s)),null,2),slug(get(ctx.s).name)+'.material.json','application/json'),'Download','secondary small'),
    button('Remove',()=>ctx.edit(s=>{
      const m=settings(s)
      delete m.items[key];delete s.attachments[slotFile(key)]
      if(!Object.keys(m.items).length)m.enabled=false
    },'commit',{panel:true}),'Trash2','secondary small')))
  return section(ctx,'Material instance',fields,true)
}
function eyePanel(ctx,key,item){
  const fields=graphFields(key,item.source)
  if(!fields.length)return []
  const details=[],main=[]
  for(const c of fields){
    const target=c.id.includes('_')?details:main
    target.push(component(ctx,c,s=>current(s,key)?.graph,{places:c.id==='Opacity'?3:2}))
  }
  const result=[section(ctx,key==='EyeShell'?'Eye occlusion':'Tear film',main,true)]
  if(details.length)result.push(section(ctx,'Eyelid masks',details,false))
  return result
}
export function addEyeSurfaces(s){
  const next=!s.look.creatorMaterials,m=settings(s)
  if(next)m.inherit=true
  m.enabled=true;m.lod='LOD0';s.look.shade='studio'
  for(const [key,source] of Object.entries(surfaces)){
    if(!m.items[key])bind(s,key,resolveInstance(key,source).item)
  }
}
export function materialNav(ctx){
  return div('pad',choose('Override type',[['maps','Texture maps'],['materials','Material slots']],ctx.materialPage?'materials':'maps',v=>{
    if(v==='materials')ctx.leaveTextureInspection()
    ctx.materialPage=v==='materials';ctx.panel(true)
  }))
}
export function materialPanel(ctx){
  const m=ctx.s.look.creatorMaterials||newSlotSet(),key=slotKeys.includes(ctx.materialKey)?ctx.materialKey:m.lod
  const item=m.items[key],count=Object.keys(m.items).length
  const options=div('pad stack',toggle('Enable material overrides',m.enabled,on=>ctx.edit(s=>{
    settings(s).enabled=on
    if(on)s.look.shade='studio'
  },'commit',{panel:true})))
  if(m.enabled){
    options.append(toggle('Inherit UI parameters and source textures',m.inherit,on=>ctx.edit(s=>{
      settings(s).inherit=on
    },'commit',{panel:true})),info(m.inherit?'Tint and finish modify the current character materials.':'Character material edits and texture maps are held aside. Disable overrides to restore them.'))
  }
  const change=slot=>{
    if(ctx.textureTeeth&&slot!=='Teeth'){ctx.textureTeeth=false;ctx.refreshDental()}
    if(levels.includes(slot)&&m.lod!==slot&&m.enabled){
      ctx.materialKey=slot
      ctx.edit(s=>settings(s).lod=slot,'commit',{panel:true})
    }else setKey(ctx,slot)
  }
  const target=select('Material slot',slotKeys.map(k=>[k,slotTitle[k]+(m.items[k]?' •':'')]),key,change)
  const digest=span('slot-count',count+' / '+slotKeys.length)
  const area=[row('Slot',target),div('slot-meta',span('slot-asset',catalog[key].slot),info(catalog[key].material.split('/').at(-1)))]
  if(catalog[key].levels.length<levels.length){
    area.push(row('Preview',select('Preview face material',levels.map(l=>[l,slotTitle[l]]),m.lod,id=>{
      ctx.edit(s=>settings(s).lod=id,'commit',{panel:true})
    })),info('Only the material level changes. The mesh stays at LOD 0.'))
    if(!catalog[key].levels.includes(m.lod)){
      const preview=catalog[key].levels[0]
      area.push(info('This slot is inactive at the selected level.'),
        button(key.startsWith('Eyelashes')?'Preview these lashes':'Preview this level',
          ()=>ctx.edit(s=>settings(s).lod=preview,'commit',{panel:true}),'Eye','link'))
    }
    if(key.startsWith('Eyelashes')){
      if(ctx.s.head?.lashes==='none')area.push(info('This character has no eyelashes. Choose a shape to see this material.'),
        button('Choose eyelashes',()=>{ctx.featureTool='lashes';ctx.switchTab('Face',false,'Features')},'Eye','link'))
    }
  }
  if(key==='Teeth')area.push(toggle('Show teeth',!!ctx.textureTeeth,on=>{
    ctx.textureTeeth=on;ctx.refreshDental();ctx.focus(on?'mouth':'head')
  }))
  const make=()=>ctx.edit(s=>{
    bind(s,key,localMaterial(key,s.look))
    s.look.shade='studio';settings(s).enabled=true
  },'commit',{panel:true})
  area.push(div('split',item?button('Frame slot',()=>ctx.focus(key==='Teeth'?'mouth':key==='Body'?'full':levels.includes(key)?'head':'eyes'),'Focus','secondary small'):
    button('New material',make,'Plus','secondary small'),button('Import material',()=>load(ctx,key),'Upload','secondary small')))
  if(!item)area.push(info('Open a Humanoit material JSON file or a tagged UE 5.9 material instance (.uasset).'))
  if(!item&&Object.hasOwn(surfaces,key)){
    const label=!m.items.EyeShell&&!m.items.LacrimalFluid?'Use Creator eye surfaces':'Use Creator '+slotTitle[key].toLowerCase()
    area.push(button(label,()=>ctx.task('Fitting eye surfaces…',async()=>{
      const s=ctx.snapshot()
      addEyeSurfaces(s)
      await ctx.replace(s,{id:ctx.saveId,fit:false,keep:true})
      ctx.focus('eyes')
    }),'Eye','link'))
  }
  const root=div('material-slots',options,section(ctx,'Assignment',area,true,digest))
  if(item)root.append(editInstance(ctx,key,item))
  if(item?.source)root.append(...eyePanel(ctx,key,item),sourcePanel(ctx,key,item))
  if(count){
    const entries=slotKeys.filter(k=>m.items[k]).map(k=>{
      const item=m.items[k],btn=button(slotTitle[k],()=>change(k),'','slot-item')
      const chip=span('slot-sample')
      chip.style.backgroundColor=item.color||'transparent'
      btn.prepend(chip);btn.append(span('',item.name));return btn
    })
    entries.push(button('Clear material slots',()=>ctx.edit(s=>{
      delete s.look.creatorMaterials
      for(const id of materialFiles)delete s.attachments[id]
    },'commit',{panel:true}),'Trash2','link'))
    root.append(section(ctx,'Assigned materials',entries,true))
  }
  return root
}
