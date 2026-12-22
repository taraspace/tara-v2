import {editableFace,isCharacterFile,writeCharacterFile,writeRecords} from '../epic/package-writer.js'
import {epicExportNotice} from '../epic/export-terms.js'
import {confirmExport} from './download.js'
import {confirmHairExport,exportGroom,includeHairNotice} from '../hair-studio/export-terms.js'
import {isRigged} from '../rig/schema.js'
import {download,slug} from './ui.js'
import {assemblyProjectFiles} from './storage.js'
import {zipSync,strToU8} from 'fflate'
import {capture} from './photo.js'
import {hasConversion} from '../character/compatibility.js'
const jsonOnly=()=>import.meta.env?.HUMANOIT_PROFILE_ONLY&&!hasConversion('normals')
import {measurementRows} from './measurement-report.js'
const quote=v=>'"'+String(v??'').replaceAll('"','""')+'"'
function wardrobeNote({included,omitted}){
  const names=items=>items.map(({name,type,inactiveMarks:n})=>{
    const label=(name||type).replace(/[\r\n]/g,' ')
    return n?label+' ('+n+' inactive damage '+(n===1?'mark':'marks')+')':label
  }).join(', ')
  const lines=[]
  if(included.length)lines.push('Included '+names(included)+'.')
  if(omitted.length)lines.push('Omitted '+names(omitted)+'. No visible mesh.')
  return lines.join(' ')
}
export function measurements(ctx){
  const rows=[['Group','Measurement','Unit','Target','Fitted','With sculpt','Minimum target','Maximum target','Read only']]
  for(const row of measurementRows(ctx))
    rows.push([row.group,row.label,row.unit,row.target,row.fitted,row.value,row.min,row.max,row.readOnly])
  return rows.map(r=>r.map(quote).join(',')).join('\r\n')+'\r\n'
}
export async function exportAsset(ctx,kind,save=download){
  if(!isCharacterFile(kind)&&!['glb','obj','assembly','animation','game','csv','maps','faceMaps'].includes(kind))
    throw Error('Unsupported export format.')
  if(ctx.s.engine==='epic'&&kind!=='csv'&&!await confirmExport(kind))return false
  const studio=ctx.stage?.figure?.studio
  if(!await confirmHairExport(exportGroom(ctx.s.look,studio,kind),studio?.asset,studio?.assetId))return false
  const run=()=>ctx.eyes ? ctx.eyes.still(()=>exportStill(ctx,kind,save)) : exportStill(ctx,kind,save)
  const inspecting=ctx.model?.head?.inspectTeeth||ctx.drawnDentalPose
  try{
    if(inspecting){ctx.suspendDental=true;ctx.draw()}
    return await (ctx.motion?ctx.motion.still(run):run())
  }finally{
    if(inspecting){ctx.suspendDental=false;ctx.draw();ctx.repaint()}
  }
}
async function exportStill(ctx,kind,download){
  const {s}=ctx
  const name=slug(s.name)
  const clothing=s.look.clothing!==false&&(s.wardrobe?.items.some(item=>item.visible!==false)||
    ['outer','bottom','head'].some(k=>s.look[k]&&s.look[k]!=='none'))
  let posed,animation
  const posedOptions={state:s,onGarments:report=>{posed=report}}
  const animationReport=report=>{animation=report}
  if(kind==='animation'||kind==='game'){
    const {exportAnimation,exportGame}=await import('../rig/local.js')
    const write=kind==='game'?exportGame:exportAnimation
    const bytes=await write(ctx,name,animationReport)
    if(clothing)ctx.notify(wardrobeNote(animation)+(animation.included.length?' Live cloth and skin response stay in Humanoit.':''))
    return download(bytes,name+'-'+kind+'.glb','model/gltf-binary')
  }
  if(isCharacterFile(kind)){
    const file=await writeCharacterFile(ctx,kind)
    return download(file.bytes,name+file.suffix,file.type)
  }
  if(kind==='csv')return download(measurements(ctx),name+'.csv','text/csv',{covered:false})
  if(kind==='maps'||kind==='faceMaps'){
    const {textureBundle}=await import('../studio/material-export.js')
    const zip=await textureBundle(ctx.stage,ctx.resolution||2048,{faceOnly:kind==='faceMaps',
      progress:label=>ctx.dom.busy.textContent=label})
    return download(zip,name+(kind==='faceMaps'?'-face-maps':'-materials')+'.zip','application/zip')
  }
  const {glb,obj}=await import('../studio/rig-export.js')
  const {withBakedHair}=await import('../hair-studio/bake.js')
  return withBakedHair(ctx,async()=>{
  if(kind==='obj')return download(await obj(ctx.stage,name),name+'.obj','text/plain',{covered:s.engine==='epic'})
  if(kind==='assembly'){
    const state=ctx.snapshot(true)
    const files={
      ...await assemblyProjectFiles(state),
      'measurements.csv':strToU8(measurements(ctx)),
      'preview.png':new Uint8Array(await (await capture(ctx)).arrayBuffer()),
      'character.glb':await glb(ctx.stage,name,ctx.resolution,null,posedOptions)
    }
    includeHairNotice(files,state.look?.groom,ctx.stage.figure.studio?.asset,ctx.stage.figure.studio?.assetId)
    if(isRigged(s)){
      const {exportAnimation}=await import('../rig/local.js')
      files['animation.glb']=await exportAnimation(ctx,name,animationReport)
      if(s.rig.options?.multi){
        const {default:adapter}=await import('../rig/influences.js?raw')
        files['three/influences.js']=strToU8(adapter)
      }
    }
    files['README.txt']=strToU8([
        s.name,'',
        files['project.json']?'Open this ZIP in Humanoit to edit the shape. Rebuild the animation rig in Pose if needed.':
          'Keep the original Humanoit project to edit this imported identity. Its source files are excluded from this assembly.',
        'character.glb is a Y-up rig in metres. The visible pose is its bind pose.',
        'It has four influences per vertex and a texture atlas. Pose corrections are baked at the current pose.',
        ...(clothing?['character.glb wardrobe · '+wardrobeNote(posed),
          'Posed garments use the committed drape, approximate skin weights and standard materials.',
          'Stocking maps carry committed damage. Live tears, fabric highlights, cloth motion and skin response stay in Humanoit.']:[]),
        ...(isRigged(s)?['animation.glb uses a neutral bind and 1,185 joints. Use expression shapes separately from joint animation.',
        ...(clothing?['animation.glb wardrobe · '+wardrobeNote(animation)]:[]),
        ...(animation?.included.length?['Clothing shares the body skeleton. Extreme poses may need corrective shapes.']:[]),
        s.rig.options?.multi?'Multi-weight GLB. Call enableFullSkin(gltf.scene) from three/influences.js after loading in Three.js.':'The portable GLB fits four influences per vertex.']:[]),
        jsonOnly()?
          'Import the .body and .face.json files in state/ separately to transfer the body or face.':
          'state/ contains the two Creator records. Import them independently to transfer the body or face.',
        'The preview image shows the studio camera at export time.',
        ...epicExportNotice
      ].join('\n'))
    const records=await writeRecords(ctx,jsonOnly()?['body']:undefined)
    files['state/'+name+'.body']=records.body
    if(jsonOnly())files['state/'+name+'.face.json']=(await editableFace(ctx)).bytes
    else files['state/'+name+'.face']=records.face
    const saved=await download(zipSync(files,{level:0}),name+'-assembly.zip','application/zip')
    if(saved&&!files['project.json'])ctx.notify('Assembly exported. Save the editable project separately to keep imported sources.')
    return saved
  }
  const bytes=await glb(ctx.stage,name,ctx.resolution,null,posedOptions)
  if(clothing)ctx.notify(wardrobeNote(posed)+' Posed bind. Live cloth and skin response stay in Humanoit.')
  return download(bytes,name+'.glb','model/gltf-binary',{covered:s.engine==='epic'})
  })
}
