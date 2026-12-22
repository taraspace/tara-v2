import {fileRoute,matchesHash} from '../../services/package-catalog.mjs'
import files from '../../services/pack-files.json' with {type:'json'}
import {ensureCompanion,localFetch} from '../platform/companion.js'
import {fingerprint} from '../state/source.js'
import {converted,decodeRecord,hasConversion,registerRecord} from './compatibility.js'

// Only accept the pinned validation records, even in a user-supplied bundle.
// Never treat a project-provided schema as authority for its own rig.
export const pins={
  'body-schema':[58726,'2c34d5ad73a9d3ca19d4a73c7915aafcaa044bf6d62169abb5bdb7a71a05b24b'],
  'face-schema':[9410,'14720782fa2e7975916afb7f6a869b223481b76a050f87c1c32efc5c66306805']
}
const recordPath=name=>'assets/'+pins[name][1]
const ready=new Map()
export function schemasFor({attachments={},engine}){
  if(engine!=='epic')return []
  return ['body','face'].filter(k=>{
    const a=attachments[k]
    return a&&a.format!=='creator-'+k&&!(k==='face'&&a.format==='humanoit-face-fit')
  }).map(k=>k+'-schema')
}
export async function verifyRecord(name,bytes){
  if(!Object.hasOwn(pins,name)||bytes?.length!==pins[name][0]||await fingerprint(bytes)!==pins[name][1])
    throw Error('Damaged character migration record. Reopen the original project to convert it again.')
}
const cancelled=()=>new DOMException('Project conversion cancelled. The original is unchanged.','AbortError')
async function installed(key){
  const response=await localFetch('packages',fileRoute(key),{cache:'no-store'},{interactive:false})
  if(response.status===404)return null
  if(!response.ok)throw Error('Reconnect Companion to convert this project.')
  const bytes=new Uint8Array(await response.arrayBuffer())
  if(!matchesHash(files[key],bytes.length,await fingerprint(bytes)))throw Error('Invalid DNA package. Check Companion and retry.')
  return bytes
}
async function readSources(names){
  if(!await ensureCompanion('packages',{migration:true}))throw cancelled()
  const keys=[...new Set(names.map(name=>name==='face-schema'?'Runtime/dna/face-v1.bin':'Runtime/dna/assembly-v1.bin'))]
  const inputs={}
  let offered=false
  for(const key of keys){
    let data=await installed(key)
    if(!data&&!offered){
      offered=true
      const {characterSetup}=await import('../app/character-setup.js')
      if(!(await characterSetup({migration:true}))?.ready)throw cancelled()
      data=await installed(key)
    }
    if(!data)throw Error('The DNA package is incomplete. Check Companion and reopen the original.')
    inputs[key]=data
  }
  return inputs
}

async function prepare(names){
  const inputs=await readSources(names)
  if(names.includes('layout-combined')){
    const {unpackAssembly}=await import('../dna/archive.js')
    const body=unpackAssembly(inputs['Runtime/dna/assembly-v1.bin'])
    await registerPaint({name:'combined_lod0_mesh',count:body.counts[0],
      layout:body.combined0Topology,uv:body.combined0UV})
  }
  if(names.includes('face-schema')){
    const {makeRecord,faceSchema}=await import('./migration-records.js')
    const {unpackFaceArchive}=await import('../dna/face.js')
    const schema=await faceSchema(unpackFaceArchive(inputs['Runtime/dna/face-v1.bin']))
    const bytes=makeRecord(schema)
    await verifyRecord('face-schema',bytes)
    registerRecord('face-schema',schema)
    ready.set('face-schema',bytes)
  }
}

async function registerPaint(meta){
  const {decodeLayout}=await import('../conform/topology.js')
  registerRecord('layout-combined',decodeLayout('combined',meta))
  ready.set('layout-combined',true)
}

async function needsReference(state,archive){
  const bytes=archive['assets/'+state.attachments.face.id]
  if(!bytes)throw Error('Missing saved face attachment.')
  const {needsFaceRecord}=await import('../dna/import-layout.js')
  return needsFaceRecord(bytes)
}

export async function prepareMigration(state,archive={},legacyPaint=false){
  const needed=schemasFor(state),missing=[]
  let changed=legacyPaint
  for(const key of needed){
    // Check previously converted bundles too. No project can supply its own
    // trusted format, and the browser no longer needs a body record.
    const bytes=archive[recordPath(key)]
    if(bytes)await verifyRecord(key,bytes)
    if(key!=='face-schema'||!await needsReference(state,archive))continue
    if(bytes){
      registerRecord(key,await decodeRecord(bytes))
      ready.set(key,bytes)
    }else{
      if(!ready.has(key)&&!hasConversion(key))missing.push(key)
      changed=true
    }
  }
  if(legacyPaint&&!ready.has('layout-combined')&&!hasConversion('layout-combined')){
    const {projectPaintLayout}=await import('../dna/import-layout.js')
    const bytes=needed.includes('body-schema')&&archive['assets/'+state.attachments.body.id]
    const layout=bytes&&await projectPaintLayout(bytes)
    if(layout)await registerPaint(layout)
    else missing.push('layout-combined')
  }
  if(missing.length)await prepare(missing)
  return changed
}

export async function includeMigration(state,archive){
  const key='face-schema'
  if(!schemasFor(state).includes(key)||!await needsReference(state,archive))return
  let bytes=ready.get(key)
  if(!bytes){
    const {makeRecord}=await import('./migration-records.js')
    bytes=makeRecord(await converted(key))
    await verifyRecord(key,bytes)
  }
  archive[recordPath(key)]=bytes
}
