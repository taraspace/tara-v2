// Older projects can carry their own DNA. Pin the invariant sections against
// known format fingerprints, never against a manifest supplied by the project.
// Mutable positions, joints, normals and skin still go through the DNA readers.
import {Reader,requireDNA,directory,fileBytes} from './format.js'
import {fingerprint} from '../state/source.js'

const definitions={
  combined:['1081e1e0211a56dbd24c086047a516118162ec126c6a9dd10a76875332088bc2','f5acb80b6eb68809f6935065bbe4d7f315a3e6cd0683548a2064a2be89c0e0e0'],
  body:['177aaf40b420984db4e8e94b8c818707fe47c29a0c998ac9ebdad26dff158826','7125b40125a7924d78115fea97aeddcc4d59cecbd1ff5683afe48ca0c29edecf'],
  face:['47834cf1a5020e24d517225243a82e59b8e1eab208dcfef41800b1374104b7af','86503ea17be73b320db07a55f85a7fa27fffb6d3b853e5c06ead18ba555ff2e1']
}
const geometry={
  combined:'f5076988cfe26b416ab61f0f53dc4047018107b2e1edc1e7952b60e195929b63',
  body:'c7dd5511ecf8987b2e0fbbbd351822669c7f0163eb2d5b06d14e1649e0381847',
  face:'ba8e4e3e684a45f2e7471849549b752a6931dd52082e6ded22fce25b9905c710'
}
export const parts={desc:65537,defn:65537,bhvr:65537,geom:65537,mlbh:65536,rbfb:65536,rbfe:65536,jbmd:65536,twsw:65536}
const span=async data=>[data.length,await fingerprint(data)]
const digest=items=>fingerprint(new TextEncoder().encode(JSON.stringify(items)))

// A posed file may have rebased its driver targets. Before writing any
// reference values, verify the entire range list against the known format.
// The solver digest below then verifies all bytes, including the rebuilt ones.
async function referenceTargets(bytes){
  requireDNA(bytes.length===16457,'Unexpected pose data.')
  if(await fingerprint(bytes)==='f622d558c7c8ebbf87260b9532f190bc1c0d1053176ba850ecd2de42c24a8f02')return bytes
  const {ranges}=await import('../conform/custom/posed-rbf.js')
  const targets=ranges(bytes)
  requireDNA(await digest(targets)==='abfec341604a75dc7782af66779cc2ed95684163beb4ade80d544c49a4957681','Unknown pose mapping.')
  const {drivers}=await import('../posing/solver-data.js')
  const base=Uint8Array.from(bytes),view=new DataView(base.buffer)
  for(const [i,{offset,samples}] of targets.entries()){
    const values=drivers[i][6]
    requireDNA(values.length===samples*4,'Unsupported driver.')
    for(let j=0;j<values.length;j++)view.setFloat32(offset+4*j,values[j])
  }
  return base
}

async function solvers(layers,face){
  const t={parts}
  for(const [k,revision] of Object.entries(parts)){
    const item=layers.get(k)
    requireDNA(item?.revision===revision,'Unsupported '+k+' revision.')
    t[k]=item.payload
  }
  const keys=['bhvr','mlbh','rbfb','rbfe','twsw']
  if(face){
    const hash=await fingerprint(t.jbmd)
    requireDNA(hash==='54331c2e25004afacd215a47d69e033ec63675068b5e458ed0106e0fdee01245'||
      hash==='df3f619804a92fdb4057192dc43dd748ea778adc52bc498ce80524c014b81119','Unsupported face metadata.')
  }else{
    // Only the coefficients can change. Include all offsets and counts.
    const {visitGroups}=await import('./rig.js')
    t.rbfb=await referenceTargets(t.rbfb)
    t.bhvr=Uint8Array.from(t.bhvr)
    visitGroups(t.bhvr,(_r,_c,k)=>t.bhvr.fill(0,k,k+4))
    keys.push('jbmd')
  }
  const hash=await digest(await Promise.all(keys.map(k=>span(t[k]))))
  requireDNA(hash===(face?'ba13570702773d1cb1eaff0ee21f59891314a57618a07744b45c8b7ddf1ee22a':
    '406d65dfef88e69f6ce52c36d025fecc6b84622bf9795cb45c3caa4e57998015'),'Incompatible character solvers.')
  t.bhvr=layers.get('bhvr').payload
  return t
}

// Separate body files use their own vertex numbers, including a shared neck
// seam. Match each quad to the editor's welded surface, one corner ahead.
export function bodyCorrespondence(quads,topology,count){
  const r=new Reader(topology),size=r.u32()
  requireDNA(size<=topology.length/12,'Invalid vertex table.')
  const ids=Uint32Array.from({length:size},()=>r.u32())
  for(let i=0;i<2;i++){r.expect(size);r.take(size*4)}
  const n=r.u32(),start=quads.length-4*n
  requireDNA(start>=0,'Missing body surface.')
  const map=new Uint16Array(count).fill(65535)
  for(let i=start;i<quads.length;i+=4){
    r.expect(4,'quad corner')
    for(let j=0;j<4;j++){
      const v=ids[r.u32()],w=quads[i+(j+1)%4]
      requireDNA(v<count&&w<65535&&(map[v]===65535||map[v]===w),'Incompatible body correspondence.')
      map[v]=w
    }
  }
  r.done()
  requireDNA(!map.includes(65535),'Incomplete body surface.')
  return map
}

const combinedUV=[453944,117984,42632,12400]
const combinedTopology=[1769120,449148,157088,44100]
function bodySpans(mesh,count,uv,topology){
  mesh.take(12+12*count)
  const u=mesh.take(uv)
  mesh.take(12+12*count)
  return [u,mesh.take(topology)]
}

// A combined character includes the original paint chart. Only pass it to
// the texture converter after checking both the UVs and the polygon layout.
export async function projectPaintLayout(bytes){
  const {layers}=directory(await fileBytes(bytes))
  const r=new Reader(layers.get('geom').payload)
  r.expect(4,'body mesh')
  const mesh=new Reader(r.take(r.u32())),count=54412
  if(mesh.view.getUint32(0)!==count)return null
  const [uv,layout]=bodySpans(mesh,count,combinedUV[0],combinedTopology[0])
  if(await digest([count,await span(uv),await span(layout)])!=='035bb90e034582c552d112b0e0dd0a0db3ff29981b9d2b7749ae526d0dfad6b6')return null
  return {name:'combined_lod0_mesh',count,uv,layout}
}

export async function bodyImportLayout(layers,body,fixed){
  // fixedIdentity has already verified all non-descriptor bytes for fixed rigs.
  const t=fixed?{parts,geom:layers.get('geom').payload}:await solvers(layers,false)
  const hash=!fixed&&await fingerprint(t.defn.subarray(0,t.defn.length-6*(342*4+4)))
  const variant=fixed?'combined':['combined','body'].find(k=>definitions[k].includes(hash))
  requireDNA(variant,'Unknown body definition.')
  t.checkedVariant=variant
  t.counts=[54412,13575,4597,1239]
  t.limits=[12,8,8,4]
  const separate=variant==='body'
  const counts=separate?[30455,7622,3328,985]:t.counts
  const uv=separate?[258680,68552,31800,9920]:combinedUV
  const topology=separate?[996184,254888,114600,34668]:combinedTopology
  const r=new Reader(t.geom),checks=[]
  r.expect(4,'body mesh')
  for(const [i,count] of counts.entries()){
    const mesh=new Reader(r.take(r.u32()))
    const [u,p]=bodySpans(mesh,count,uv[i],topology[i])
    t[variant+i+'UV']=u
    t[variant+i+'Topology']=p
    if(!fixed)checks.push(Promise.all([count,span(u),span(p)]))
    if(separate)t['bodyIndex'+i]={length:count}
  }
  r.done()
  if(!fixed)requireDNA(await digest(await Promise.all(checks))===geometry[variant],'Incompatible body surface.')
  if(separate){
    t.bodyIndex0=bodyCorrespondence(body.quads,t.body0Topology,counts[0])
    requireDNA(await fingerprint(t.bodyIndex0)==='2773c14e2719393950bb5df5ba12eb2edc45fefce7835acec9fe026f9566afae','Incompatible body order.')
  }
  return t
}

// Some third-party writers round neutral rotations. Keep the previous
// tolerance check against a verified reference for those files only.
async function standardRotation(definition){
  return await fingerprint(definition.subarray(-3*(4+870*4)))==='b21b00245887baa3b6a5382cf4232d68ea327d4ce91a4f1dd2be2d81f1bba7c2'
}
export async function needsFaceRecord(bytes){
  const {layers}=directory(await fileBytes(bytes))
  return !await standardRotation(layers.get('defn').payload)
}
export async function faceImportLayout(layers){
  const t=await solvers(layers,true)
  const n=870,prefix=t.defn.subarray(0,t.defn.length-6*(4*n+4))
  requireDNA(definitions.face.includes(await fingerprint(prefix)),'Unknown face definition.')
  t.definition=prefix
  const joints=new Reader(t.defn.subarray(prefix.length-4-2*n))
  joints.expect(n,'face parent')
  t.parents=Uint16Array.from({length:n},()=>joints.u16())
  joints.xyz(n,1000)
  t.rotation=joints.xyz(n,720)
  joints.done()
  if(!await standardRotation(t.defn)){
    const {converted}=await import('../character/compatibility.js')
    t.rotation=(await converted('face-schema')).rotation
  }
  const names=new TextDecoder().decode(prefix).match(/\w+_lod\d_mesh/g)
  requireDNA(names?.length===50,'Invalid face mesh names.')
  const r=new Reader(t.geom),checks=[]
  r.expect(names.length,'face mesh')
  t.meshes=names.map((name,i)=>{
    const bytes=r.u32(),mesh=new Reader(r.take(bytes)),count=mesh.u32()
    mesh.take(8+12*count)
    const size=mesh.view.getUint32(mesh.p)
    const u=t['uv'+i]=mesh.take(8+8*size)
    mesh.take(12+12*count)
    const p=t['topology'+i]=mesh.take(bytes-mesh.p)
    checks.push(Promise.all([count,span(u),span(p)]))
    return {name,lod:Number(name.match(/_lod(\d)/)[1]),count,bytes}
  })
  r.done()
  requireDNA(await digest(await Promise.all(checks))===geometry.face,'Incompatible face surface.')
  return t
}
