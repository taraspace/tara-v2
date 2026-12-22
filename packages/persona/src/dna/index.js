// Offline body DNA assembly. All skin, pose and shape data are
// generated locally from the matching body rig. No upload or native bridge.
import {projectedState} from '../epic/projection.js'
import {assembly} from './archive.js'
import {Reader,assemble,directory,descriptor,writeDescriptor,fileBytes,requireDNA,equalBytes} from './format.js'
import {readDefinition,writeDefinition,writeBehavior,checkBehavior} from './rig.js'
import {writeGeometry,readGeometry} from './geometry.js'
import {metadata,restore,displayName} from './state.js'
import {createIdentity,retainNative,preservedLayers,exportedSkin} from './identity.js'
import {fixedIdentity} from './compatibility.js'
import {compatiblePosedRBF} from '../conform/custom/posed-rbf.js'
import {readPosedBehavior} from './posed-rig.js'

// Cheap routing check before loading either assembly archive. The actual
// importers still verify every layer, hierarchy and topology independently.
export async function sniffDNA(file){
  const bytes=await fileBytes(file)
  const {layers}=directory(bytes)
  const meshes=new Reader(layers.get('geom').payload)
  const count=meshes.u32()
  const first=new Reader(meshes.take(meshes.u32()))
  const n=first.u32()
  const variant=count===50&&n===24049?'face':count===4&&n===54412?'combined':count===4&&n===30455?'body':null
  requireDNA(variant,'Choose a matching MetaHuman body or face DNA file.')
  descriptor(layers.get('desc').payload,variant==='face'?8:4)
  for(let axis=0;axis<3;axis++){
    if(axis)first.expect(n,'position')
    first.take(n*4)
  }
  return variant
}

function requireBody(b){
  requireDNA(b?.engine==='epic'&&b.vertexCount===54412&&b.jointNames?.length===342&&b.parents?.[0]===-1,
    'Open the MetaHuman body editor to use DNA files.')
}
export async function exportBodyDNA(b,m,{variant='combined',name,state,includeMetadata=true}={}){
  requireBody(b)
  requireDNA(variant==='body'||variant==='combined','Select a combined or separate body mesh.')
  // Copy the mutable skin before any await. The viewport may change pose
  // or switch identities while the local assembly archive loads.
  const skin=m?.skin
  requireDNA(skin&&m.restPositions&&m.restJoints&&m.restRotations,'Export requires the neutral fit.')
  const native=preservedLayers(m,variant)
  const selected=exportedSkin(m,native)
  const snapshot={...m,skin:{offsets:selected.offsets.slice(),weights:selected.weights.slice(),jointIds:selected.jointIds.slice()}}
  const settings=state&&structuredClone(state)
  const table=await assembly()
  const layers={...table}
  if(native)for(const key of ['rbfb','rbfe','jbmd','twsw','mlbh'])layers[key]=native[key]
  layers.defn=native?.defn??writeDefinition(b,snapshot,table[variant+'Def'])
  layers.geom=native?.geom??writeGeometry(b,snapshot,table,variant)
  layers.bhvr=native?.bhvr??writeBehavior(table.bhvr,snapshot.globals,snapshot.balancedShoulders?b:null)
  const meta=includeMetadata?await metadata(b,snapshot,settings,layers):new Map()
  layers.desc=writeDescriptor(table.desc,displayName(name??settings?.name),meta)
  return assemble(table.parts,layers)
}

export async function importBodyDNA(b,file,{headOptions}={}){
  requireBody(b)
  const bytes=await fileBytes(file)
  const {version,layers}=directory(bytes)
  const desc=descriptor(layers.get('desc').payload)
  const local=import.meta.env?.HUMANOIT_PROFILE_ONLY
  const schema=local?await import('./import-layout.js'):await assembly()
  const fixed=layers.get('defn').payload.length===19828?await fixedIdentity(layers,schema):null
  const table=local?await schema.bodyImportLayout(layers,b,fixed):schema
  const rig=readDefinition(b,layers.get('defn').payload,table,fixed)
  const {variant}=rig
  let posed=false
  if(!fixed)for(const key of ['mlbh','rbfb','rbfe','jbmd','twsw']){
    const layer=layers.get(key)
    requireDNA(layer?.revision===table.parts[key],'Expected matching MetaHuman body solvers.')
    if(equalBytes(layer.payload,table[key]))continue
    requireDNA(variant==='combined'&&key==='rbfb'&&compatiblePosedRBF(layer.payload,table[key]),'Expected matching MetaHuman body solvers.')
    posed=true
  }
  if(!fixed)checkBehavior(layers.get('bhvr').payload,table.bhvr)
  if(posed)rig.corrections=readPosedBehavior(layers,table)
  const meshes=readGeometry(layers.get('geom').payload,table,variant,fixed)
  const editor=await restore(b,desc,layers)
  if(editor.state?.head&&!b.head&&b.enableHead){
    if(headOptions!==undefined||typeof window!=='undefined')await b.enableHead(headOptions)
  }
  const info={version,variant,fixed,...(posed?{posed}:{}),mesh:variant+'_lod0_mesh',vertices:meshes[0].positions.length/3,
    joints:b.jointNames.length,lods:meshes.length,counts:meshes.map(m=>m.positions.length/3),
    database:desc.database,solvers:72,hasState:!!editor.state}
  const name=displayName(desc.name||file?.name?.replace(/\.dna$/i,''))
  const scale=editor.state?.scale??1
  const model=scale===1?b:projectedState(b,{scale,floor:true,head:editor.state?.head})
  const identity=retainNative({...createIdentity(model,rig,meshes[0],table,editor),fixed,scale},variant,layers)
  return {name,info,...identity}
}
