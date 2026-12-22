import {strFromU8,strToU8,zipSync} from 'fflate'
import {N,stride,accentMask} from '../curves.js'
import {guideRootLengths,rootMaterial,rootPigmentGLSL} from '../root-pigment.js'
import {detailOrder} from './render-geometry.js'
import {hairGLSL} from './optics.js'
import {scalpOrigin} from '../scalp-field.js'

// Inverse bind is evaluated once at load. Keeping it implicit avoids a
// duplicate 5.76 MB of floating point offsets on a 20k-fiber groom.
const bindings=`
// Frame columns are N, B, T. p and center are head-local metres.
// When guideWidths is present, multiply each detail radius by
// guideWidths[links[fiber]]. Card coverage remains independent.
vec3 lockOffset(vec3 p, vec3 center, mat3 frame){
  return (p-center)*frame;
}
vec3 lockPoint(vec3 offset, vec3 movedCenter, mat3 movedFrame){
  return movedCenter+movedFrame*offset;
}
`
const types={f32:Float32Array,u32:Uint32Array,i32:Int32Array,u16:Uint16Array,u8:Uint8Array,i8:Int8Array}
const bytes=v=>new Uint8Array(v.buffer,v.byteOffset,v.byteLength)

function matches(file,source){
  if(file?.byteLength!==source.byteLength)return false
  if(file.buffer===source.buffer&&file.byteOffset===source.byteOffset)return true
  const view=bytes(source)
  for(let i=0;i<view.length;i++)if(file[i]!==view[i])return false
  return true
}

// View masks use the full dense index space, independent of detailOrder.
function addExposure(add,exposure,count){
  if(exposure==null)return
  const {resolution,blockSize,blocksPerFiber,directions,masks}=exposure
  if(resolution!==4||blockSize!==4||blocksPerFiber!==Math.ceil((N-1)/blockSize))
    throw Error('Invalid Runtime exposure layout')
  const viewCount=4*resolution*resolution+2,wordsPerView=Math.ceil(count*blocksPerFiber/32)
  add('exposure.directions',directions,'f32',viewCount,3)
  add('exposure.masks',masks,'u32',viewCount,wordsPerView)
  for(let k=0;k<directions.length;k+=3){
    const length=Math.hypot(directions[k],directions[k+1],directions[k+2])
    if(!(Math.abs(length-1)<1e-5))throw Error('Invalid Runtime exposure direction')
  }
  return {
    version:1,resolution,blockSize,blocksPerFiber,viewCount,wordsPerView,
    directions:'exposure.directions',masks:'exposure.masks',
    viewSpace:'head-local, head to camera',bitOrder:'least-significant first',
    bit:'fiber * blocksPerFiber + section',keep:1,
    stations:'section * blockSize through min((section + 1) * blockSize, stations - 1)'
  }
}

export function buildRuntimeZip({files,bake,fibers,scalp}){
  if(bytes(Uint16Array.of(1))[0]!==1)throw Error('Runtime export requires a little-endian host')
  const {rig,fiberLocks,optics,cards,seams,representatives}=bake
  const {parent,parentCount,parentRepresentatives,frames}=rig
  const {ids,keys,out}=fibers
  const locks=parent.length,count=ids.length,vertices=cards.lockIds.length,triangles=cards.indices.length/3
  const result={...files},arrays={}
  for(const key of Object.keys(files)){
    if(key.startsWith('locks/')||!(files[key] instanceof Uint8Array))throw Error('Invalid Runtime file '+key)
  }
  const recipe=JSON.parse(strFromU8(files['style.json']))
  const guides=files['hold.f32']?.byteLength/4
  if(!recipe.groom||recipe.samples!==N||!locks||!count||!vertices||
    !Number.isInteger(guides)||!Number.isInteger(triangles)||frames.kinds.length!==locks||
    files['rest.f32']?.byteLength!==guides*stride*4||out.length!==count*stride||
    !(ids instanceof Uint16Array)||!(out instanceof Float32Array)||ids.some(id=>id>=guides)||
    (files['guide-times.f32']&&files['guide-times.f32'].byteLength!==count*N*4))
    throw Error('Incomplete Runtime data')
  if(!matches(files['fibers.f32'],out)||!matches(files['links.u16'],ids))
    throw Error('The legacy fibers no longer match the Runtime fit')

  // Every payload is a packed, zero-offset view in its own archive member.
  // Never include prefix/suffix bytes from the owning buffer.
  function add(name,array,type,...shape){
    if(!(array instanceof types[type])||array.length!==shape.reduce((a,b)=>a*b,1))
      throw Error('Invalid Runtime array '+name)
    const file='locks/'+name.replaceAll('.','/')+'.'+type
    arrays[name]={file,type,shape,byteLength:array.byteLength}
    result[file]=bytes(array)
    return name
  }
  add('fiberLocks',fiberLocks,'u16',count)
  add('keys',keys,'u32',count)
  add('representatives',representatives,'u16',locks)
  add('parent',parent,'u16',locks)
  add('parentRepresentatives',parentRepresentatives,'u16',parentCount)
  add('seams',seams,'u16',locks)
  if(fiberLocks.some(i=>i>=locks)||parent.some(p=>p>=parentCount)||
    parentRepresentatives.some((l,p)=>parent[l]!==p)||representatives.some((i,l)=>fiberLocks[i]!==l))
    throw Error('Invalid Runtime hierarchy')
  for(let i=0;i<locks;i++){
    const start=representatives[i]*stride
    for(let k=0;k<stride;k++)if(frames.centers[i*stride+k]!==out[start+k])
      throw Error('The settled fibers no longer match the Runtime bake')
  }
  if(fibers.inner)add('inner',fibers.inner,'u8',count)
  if(fibers.shade)add('shade',fibers.shade,'f32',count)
  if(fibers.sourceLocks)add('sourceLocks',fibers.sourceLocks,'i32',count)
  add('guideDye',accentMask(recipe.groom).subarray(0,guides),'f32',guides)
  const roots=guideRootLengths(recipe.groom)
  if(roots)add('guideRootLengths',roots.subarray(0,guides),'f32',guides)
  const widths=recipe.groom.guideWidths
  if(widths?.some(v=>v!==100))add('guideWidths',Float32Array.from(widths.slice(0,guides),v=>v*.01),'f32',guides)
  const order=detailOrder(bake,fibers)
  add('detailOrder',order,'u16',order.length)
  for(const name of ['centers','axes','tangents','normals','binormals'])
    add('frames.'+name,frames[name],'f32',locks,N,3)
  for(const name of ['radii','coreRadii'])add('frames.'+name,frames[name],'f32',locks,N,2)
  for(const name of ['u','arcLengths','curvature','twist'])add('frames.'+name,frames[name],'f32',locks,N)
  for(const name of ['lengths','holds'])add('frames.'+name,frames[name],'f32',locks)
  add('frames.zones',frames.zones,'u8',locks)
  add('frames.tie',frames.tie,'i8',locks)
  add('visibility',optics.visibility,'u8',locks,N,4)
  if(optics.sheen!=null)add('sheen',optics.sheen,'u8',locks,N,4)

  if(cards.indices.some(i=>i>=vertices)||cards.lockIds.some(l=>l>=locks)||
    cards.stations.some(j=>!Number.isInteger(j)||j<0||j>=N))throw Error('Invalid Runtime card binding')
  add('cards.positions',cards.positions,'f32',vertices,3)
  add('cards.uv',cards.uv,'f32',vertices,2)
  add('cards.indices',cards.indices,'u32',triangles,3)
  add('cards.lockIds',cards.lockIds,'u16',vertices)
  add('cards.stations',cards.stations,'f32',vertices)
  const levels=[cards.atlas,...cards.atlas.mips].map(({size,coverage,flow},i)=>({
    size,coverage:add('atlas.'+i+'.coverage',coverage,'u8',size,size,4),
    flow:add('atlas.'+i+'.flow',flow,'u8',size,size,4)
  }))
  const manifest={
    schema:'forma.hair.locks',version:1,byteOrder:'little',layout:'row-major, last dimension contiguous',
    space:{origin:'portrait-local',units:'m',up:'+Y',front:'+Z',handedness:'right',angles:'rad'},
    counts:{fibers:count,guides,locks,parents:parentCount,stations:N,vertices,triangles,strips:cards.cards.length},
    legacy:{style:'style.json',fibers:'fibers.f32',guides:'rest.f32',links:'links.u16',hold:'hold.f32',
      times:files['guide-times.f32']?'guide-times.f32':undefined,contact:files['contact.u8']?'contact.u8':undefined},
    binding:{columns:['normals','binormals','tangents'],center:'frames.centers',shader:'locks/hair.glsl',
      fiber:'fiberLocks[i] * stations + j',vertex:'cards.lockIds[v] * stations + cards.stations[v]',
      chain:'fiber -> fine lock -> parent -> representative fine lock'},
    kinds:frames.kinds,strips:cards.cards,arrays,
    pigment:rootMaterial(recipe.groom),
    exposure:addExposure(add,bake.exposure,count),
    scalp:scalp?{array:add('scalp',scalp.data,'u8',scalp.h,scalp.w),format:'R8_UNORM',
      center:scalpOrigin,radiusScale:.2,projection:'equirectangular, +Z at u=0.5, +Y at v=1'}:undefined,
    textures:{format:'RGBA8_UNORM',origin:'bottom-left',mipMax:levels.length-1,levels,
      coverage:['opacity','longitudinal','seed','variation'],
      flow:['0.5 + 0.5 * directionU','0.5 + 0.5 * directionV','coherence','relative depth'],
      visibility:['+N','-N','+B','-B'],
      sheen:arrays.sheen?['128/255 + tangentN','128/255 + tangentB','coherence','ambient reach']:undefined}
  }
  result['locks/manifest.json']=strToU8(JSON.stringify(manifest))
  result['locks/hair.glsl']=strToU8(bindings+hairGLSL+(manifest.pigment?rootPigmentGLSL:''))
  return zipSync(result,{level:1})
}

if(typeof WorkerGlobalScope!=='undefined'&&self instanceof WorkerGlobalScope){
  self.onmessage=({data})=>{
    try{
      const bytes=buildRuntimeZip(data)
      self.postMessage({bytes},[bytes.buffer])
    }catch(error){self.postMessage({error:error.message||'Could not package runtime hair'})}
  }
}
