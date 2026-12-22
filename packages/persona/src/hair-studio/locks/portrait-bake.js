import {Color,Vector3} from 'three'
import {strToU8} from 'fflate'
import {N,accentMask,defaultAccent} from '../curves.js'
import {guideRootLengths,lockRootLengths,packDye,rootMaterial} from '../root-pigment.js'
import {packLockWidth} from '../guide-width.js'
import {cardGeometry} from './render-geometry.js'
import {bakePortraitPose,validatePortraitPose,portraitPoseGLSL,portraitPoseHLSL} from './portrait-pose.js'
import {viewDirections,viewWeights,validBindings,validExposure,fiberSeed} from './view-bins.js'
import {supportBytes} from './support.js'
import {portraitPrograms} from './portrait-programs.js'

const magic=0x31504855 // UHP1, little-endian
const {max,min,abs,round}=Math
const byte=x=>round(min(1,max(0,x))*255)
const types=new Map([[Uint8Array,'u8'],[Uint16Array,'u16'],[Int16Array,'i16'],[Uint32Array,'u32'],[Float32Array,'f32']])
function encode(meta,arrays){
  let size=0
  const layout={}
  for(const [key,array] of Object.entries(arrays)){
    const type=types.get(array.constructor)
    if(!type||!array.length)throw Error('Invalid portrait array '+key)
    layout[key]={type,offset:size,count:array.length}
    size=(size+array.byteLength+3)&~3
  }
  const header=strToU8(JSON.stringify({...meta,layout}))
  const start=(8+header.length+3)&~3
  if(start+size>64*1024*1024)throw Error('Baked motion is too large. Choose a shorter clip or High detail · GLB.')
  const bytes=new Uint8Array(start+size),dv=new DataView(bytes.buffer)
  dv.setUint32(0,magic,true)
  dv.setUint32(4,header.length,true)
  bytes.set(header,8)
  for(const [key,array] of Object.entries(arrays))
    bytes.set(new Uint8Array(array.buffer,array.byteOffset,array.byteLength),start+layout[key].offset)
  return bytes
}

// Precompute one table of enclosing triangles on the editor's octahedral
// lattice. The receiving player needs no knowledge of the direction order.
function cells(){
  const result=new Uint8Array(8*4*4*2*3)
  const ids=new Int16Array(3),weights=new Float32Array(3)
  for(let o=0;o<8;o++)for(let i=0;i<4;i++)for(let j=0;i+j<4;j++){
    for(let h=0;h<2;h++){
      if(h&&i+j>=3)continue
      const v=h?.66:.33,x=i+v,y=j+v,z=4-x-y
      viewWeights(o&1?-x:x,o&2?-y:y,o&4?-z:z,ids,weights)
      result.set(ids,(((o*4+i)*4+j)*2+h)*3)
    }
  }
  return result
}
// Camera changes blend at most three neighboring sets. Reserve enough
// space for the largest possible union, including split curve sections.
// This scan belongs to the export and is never repeated per actor.
function drawCapacity(cells,masks,flags,support){
  const words=Math.ceil(flags.length/32)
  let largest=0
  for(let j=0;j<cells.length;j+=3){
    const a=cells[j]*words,b=cells[j+1]*words,c=cells[j+2]*words
    let count=0
    for(let k=0;k<words;k++){
      for(let bits=masks[a+k]|masks[b+k]|masks[c+k];bits;bits&=bits-1){
        const flag=flags[32*k+31-Math.clz32(bits&-bits)]
        count+=flag===7||flag===3&&support?2:1
      }
    }
    largest=max(count,largest)
  }
  return largest
}
function bakeOrder(bake){
  const {cards}=bake.cards,centers=bake.rig.frames.centers
  const directions=viewDirections(),orders=new Uint16Array(cards.length*directions.length/3)
  const scores=new Float32Array(cards.length)
  for(let v=0;v<directions.length;v+=3){
    const offset=v/3*cards.length,list=orders.subarray(offset,offset+cards.length)
    for(let i=0;i<cards.length;i++){
      const a=3*N*cards[i].lock
      let depth=0
      for(let j=3;j<N;j+=5){
        const k=a+3*j
        depth+=directions[v]*centers[k]+directions[v+1]*centers[k+1]+directions[v+2]*centers[k+2]
      }
      scores[i]=depth
      list[i]=i
    }
    list.sort((a,b)=>scores[a]-scores[b]||a-b)
  }
  return orders
}

// Store local directions per rail. At playback one posed basis suffices,
// including on the two outer rails of a curved three-column lock.
function rails(bake,paint,lengths){
  const {lockIds,stations,positions,cards,uv,indices}=bake.cards
  const {normals,binormals,tangents}=bake.rig.frames
  const geometry=cardGeometry(bake)
  const {path,strip,rail}=geometry.attributes
  const direction=new Int16Array(3*lockIds.length),width=new Int16Array(direction.length)
  const dye=lengths?new Float32Array(lockIds.length):new Uint8Array(lockIds.length)
  const ranges=new Uint32Array(cards.length+1)
  const v=new Vector3(),q=new Vector3()
  for(const [id,{first,count,columns,indexStart,indexCount}] of cards.entries()){
    ranges[id]=indexStart
    ranges[id+1]=indexStart+indexCount
    for(let i=first;i<first+count;i++){
      const prev=i-first<columns?i:i-columns,next=i+columns>=first+count?i:i+columns
      const k=3*(lockIds[i]*N+stations[i])
      v.fromArray(positions,3*next).sub(q.fromArray(positions,3*prev)).normalize()
      direction[3*i]=round(32767*v.dot(q.fromArray(normals,k)))
      direction[3*i+1]=round(32767*v.dot(q.fromArray(binormals,k)))
      direction[3*i+2]=round(32767*v.dot(q.fromArray(tangents,k)))
      v.fromArray(rail.array,3*i).normalize()
      width[3*i]=round(32767*v.x)
      width[3*i+1]=round(32767*v.y)
      width[3*i+2]=round(32767*v.z)
      const lock=lockIds[i]
      dye[i]=lengths?packDye(paint[lock],lengths[lock]):byte(paint[lock])
    }
  }
  geometry.dispose()
  return {cardLock:lockIds,position:positions,uv,path:path.array,strip:strip.array,direction,width,dye,indices,ranges,orders:bakeOrder(bake)}
}

function packFine(bake,fibers,mask,roots,widths){
  const {path,tipLengths,layout}=bake.bindings
  const detail=new Uint16Array(path.length),scale=[0,0,0]
  const info=new Float32Array(Math.ceil(fibers.ids.length/256)*256*4)
  for(let k=0;k<path.length;k+=4)
    for(let d=0;d<3;d++)scale[d]=max(scale[d],abs(path[k+d]))
  for(let d=0;d<3;d++)scale[d]=max(1e-8,scale[d]/32767)
  for(let k=0;k<path.length;k+=4){
    for(let d=0;d<3;d++)detail[k+d]=32768+round(path[k+d]/scale[d])
    const t=path[k+3]
    detail[k+3]=round((t&2047)*255/2046)|(round((t>>11)*255/2046)<<8)
  }
  for(let i=0;i<fibers.ids.length;i++){
    info[4*i]=packLockWidth(bake.fiberLocks[i],widths?.[fibers.ids[i]])
    info[4*i+1]=fiberSeed(i+9847)+(fibers.ids[i]>=fibers.wispStart?2:0)
    info[4*i+2]=packDye(mask[fibers.ids[i]],roots?.[fibers.ids[i]])
    info[4*i+3]=tipLengths[i]
  }
  const flags=layout.round.map((v,i)=>v?7:layout.risks[i]?3:0)
  return {detail,scale,info,flags}
}

export function bakePortraitData(bake,fibers,look,options){
  const {rig,cards,bindings,exposure,optics,fiberLocks}=bake
  const count=fibers.ids.length,s=look.groom
  if(!validBindings(bindings,count)||!validExposure(exposure,count)||fiberLocks.length!==count)
    throw Error('Rebuild locks to prepare the console export.')
  const packed=bakePortraitPose(rig.frames,options)
  validatePortraitPose(packed)
  const {data:poseData,index:poseIndex,...pose}=packed
  const {support,scalp}=options
  const mask=accentMask(s),paint=bake.clusters.groups.map(group=>
    group.reduce((sum,i)=>sum+mask[fibers.ids[i]],0)/group.length)
  const roots=guideRootLengths(s),lengths=lockRootLengths(bake,fibers,roots)
  const {detail,scale,info,flags}=packFine(bake,fibers,mask,roots,s.guideWidths)
  const arrays={poseData,poseIndex,...rails(bake,paint,lengths),visibility:optics.visibility,sheen:optics.sheen,
    detail,info,flags,cells:cells(),masks:exposure.masks}
  if(support){
    if(!Array.isArray(support)||support.length!==pose.keys||support.some(a=>!(a instanceof Uint8Array)||a.length!==supportBytes))
      throw Error('The support clip does not match this hair animation.')
    arrays.support=new Uint8Array(support.length*supportBytes)
    for(let i=0;i<support.length;i++)arrays.support.set(support[i],i*supportBytes)
  }
  if(scalp){
    if(!(scalp instanceof Uint8Array)||scalp.length!==160*96)throw Error('Invalid scalp for console export.')
    arrays.scalp=scalp
  }
  const mips=[cards.atlas,...cards.atlas.mips]
  for(const [i,mip] of mips.entries()){
    arrays['coverage'+i]=mip.coverage
    arrays['flow'+i]=mip.flow
  }
  const meta={version:1,pose,scale,fibers:count,cards:cards.cards.length,vertices:cards.lockIds.length,
    triangles:cards.indices.length/3,size:mips[0].size,levels:mips.length,
    support:!!support,scalp:!!scalp,drawCapacity:drawCapacity(arrays.cells,arrays.masks,flags,!!support),
    tint:new Color(look.hairColor).toArray(),
    accent:new Color(s.accent??defaultAccent).toArray(),coverage:(s.coverage??100)/100,
    finish:[.0000021*s.width,.01*s.gloss,.01*s.roots,.01*s.tips]}
  Object.assign(meta,rootMaterial(s))
  if(roots)meta.packedDye=true
  if(s.guideWidths?.some(v=>v!==100))meta.packedWidths=true
  if(roots||meta.rootSpan?.[0])arrays.arcLengths=rig.frames.arcLengths
  return {bytes:encode(meta,arrays),meta}
}

export function portraitArchive(bake,fibers,look,options){
  if(!options.player)throw Error('The playback module is unavailable.')
  const {meta,bytes}=bakePortraitData(bake,fibers,look,options)
  const {pose}=meta
  const info={file:'portrait.bin',format:'UHP1',bytes:bytes.length,
    player:'portrait-player.js',locks:pose.locks,stations:pose.stations,keys:pose.keys,
    fixedStations:pose.fixed,movingStations:pose.stride,hasSpread:!!options.fan,
    garmentSupport:meta.support,cards:meta.cards,views:66}
  // All code comes from the local build. The downloadable ES module needs
  // only Three.js. The lab imports its own trusted copy, never this file.
  const player=options.player+'\nexport const loadPortrait=createPortraitLoader('+JSON.stringify(portraitPrograms)+')\n'
  const files={'portrait.bin':bytes,'portrait-player.js':strToU8(player),
    'portrait.glsl':strToU8(portraitPoseGLSL),'portrait.hlsl':strToU8(portraitPoseHLSL),
    'Portrait.txt':strToU8(portraitHelp)}
  return {info,files}
}

const portraitHelp=`Humanoit    Portrait hair    UHP1

Choose ONE close-up representation. Load portrait.glb for a portable
skinned asset. For the detailed baked result use portrait.bin with the
included Three.js ES module or adapt the pose helpers to your renderer.
Keep Near, Mid and Crowd for distance. Load each level only when needed.

Three.js WebGL2
--------------
Use an ES module bundler or import map resolving "three". Give the player
a Uint8Array and the parsed manifest. Attach the instance to a head socket
centred at the scalp. Positions are in metres, Y up, forward +Z.

import {loadPortrait} from './portrait-player.js'
const clips = await loadPortrait(bytes, manifest)
const hair = clips.create()
headSocket.add(hair.root)
hair.setTime(animationTimeSeconds)
hair.setLight(worldDirectionToLight, 1.0)

Call setTime before each frame with the character clip time in seconds.
A loop wraps to the first key. A one-shot holds the last key. Direction
and intensity remain adjustable. The hair is head relative. Apply the head
transform once. Call hair.dispose() when removing the actor. Call
clips.dispose() when all actors sharing the maps have been removed.

Native integration
------------------
Header bytes 0..3 are ASCII UHP1. Read the little-endian uint32 at byte 4
for the UTF-8 JSON header length. Round 8 + length up to four bytes for
the data start. Each layout record has element type, byte offset relative
to data start and element count. The ES module is the reference reader.
Use poseIndex as R32_UINT (24 by locks) and poseData as RGBA16_UINT
(width by height). Use unfiltered texel loads and the supplied HLSL or GLSL
samplePose function. poseKey = elapsedSeconds * fps. Set poseKeys to keys,
poseStride to stride, poseLoop to loop, poseOrigin and poseStep from pose.
The index low bit marks a moving station. The remaining bits address the
fixed group or first sample. Each moving key advances by stride.
The returned center is in portrait space. For a head socket subtract
(0, 1.61, 0.01) metres. For a local offset d use center + widthAxis*d.x
+ frame[1]*d.y + frame[2]*d.z in GLSL. In HLSL take columns explicitly or
use mul(frame, float3(0,d.y,d.z)). Use the orthonormal frame for light.

You can also decode once per unique animation time before all the passes.
Compile the same file with UHP_WRITE_PALETTE as compute, entry point main.
Use GLSL ES 310 or a compatible compute profile. Dispatch (1, ceil(locks/4),
1) into a 72 x locks RGBA32F texture. Insert a compute-to-vertex resource
barrier. Include the file with UHP_READ_PALETTE in each vertex shader and
bind that texture as hairPalette. Call samplePose just as before. This
output is specific to one clip time. Reuse it across passes and actors
at that time. Skip the dispatch when paused, culled or showing a GLB.

When rootSpan is present, apply the painted accent along the whole fiber.
Its two values give the regrowth and feather lengths in metres. With
positive regrowth, the arcLengths array gives the distance from the root
at each rest station. Mix rootDye into the painted color in optical density
as shown in the included vertex shader. These data are shared across keys.

With packedDye, each card dye value and each fiber info.z is a float.
Set code = -value - 1. The low twelve bits divided by 4095 give the accent
weight. The upper twelve bits times 0.12 / 4095 give the regrowth length
in metres for that card or fiber, replacing rootSpan.x before variation.

With packedWidths, the integer part of each fiber's info.x remains the
lock index. Multiply its fractional part by 256 to recover the local
width percentage. Zero uses the original width. Scale the fine strand
radius before projecting to pixels and leave card coverage unchanged.

Each body and garment contact is specific to the exported clip and outfit.
The reference shader uses precomputed moving support bounds when present.
A new action requires a new bake or your own simulation. The shaders are
integration helpers. This export contains no proprietary console SDK code,
compiled console build, engine plugin, character mesh or body animation.
`
