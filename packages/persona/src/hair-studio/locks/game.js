import {strToU8,zipSync} from 'fflate'
import {N} from '../curves.js'
import {includeHairNotice} from '../export-terms.js'
import {scalpOrigin} from '../scalp-field.js'
import {buildCards} from './cards.js'
import {gameCores,frameFringe,midCoverage} from './game-core.js'
import {gameRig,clipFor} from './game-rig.js'
import {gameGlb} from './game-glb.js'
export {staticMesh} from './game-glb.js'

const levels=[
  {name:'near',minHeadPixels:180,budget:3000,size:1024},
  {name:'mid',minHeadPixels:65,budget:1500,size:512},
  {name:'crowd',minHeadPixels:0,budget:500,size:0}
]

const readme=`Humanoit • Game hair
=======================

Each GLB stands alone. Load one level at a time, in metres with Y up and
the face toward +Z. Parent the entire imported scene to the character's
head socket. The pivot represents the scalp centre. If your rig's head
bone sits elsewhere, align the socket once at bind pose. For a raw
portrait-space comparison add [0, 1.61, 0.01] metres to the scene root.

In Three.js, load the file using GLTFLoader, add gltf.scene to the socket,
then use an AnimationMixer on that scene and play gltf.animations[0] if
present. Near and mid contain head-relative secondary motion. Use the
authored clip with its matching motion. When loop is true the final key
repeats the first key at the exact loop duration. Otherwise play once.
Disable the clip when using your own spring joints. A sample swing, if
listed in the manifest, is only a preview. Crowd is rigid.

All levels derive from the same fitted hair volume. The volume writes
depth and uses a grayscale PNG of fitted strand streaks. Near and mid
trim the volume tips at a 0.47 alpha cutoff. Crowd is opaque.

Near adds blended contour strips. Mid masks the strips at 0.24. Their
embedded PNGs store grayscale streaks with coverage in alpha. Coverage
edits adjust the contour density, retaining 25% optical depth at zero.
The half-resolution direction map encodes tangent-space anisotropic
highlight direction in RG and coherence in B. Vertex colors bake pigment,
paint and local occlusion. KHR_materials_anisotropy is optional.

PNGs contain only level zero. The manifest estimates texture memory for
uncompressed RGBA8 at this level. Full mip chains add about one third.
For native compression preserve each mask's cutoff during mip generation
and keep the direction map linear. Inspect seams after device compression.

Switch using projected head diameter. The manifest suggests starting
thresholds. Add hysteresis and preserve clip time when swapping. Test
frame time, overdraw, transparency and thermals on each actual device.
The compressed joints approximate the original motion. Shell and strips
share a spatial blend of up to four joints. To protect thin triangles
the joint fit soft-limits large pivot shifts to 36 mm and rotations to
0.09 radians relative to rest. Vertex motion can exceed these values.
Body animation, live collisions and an editable groom are excluded.
Rebake when the fitted head, outfit, cut or motion changes.
`

// Reserve a share of the strip budget for the long locks falling in
// front of the shoulders. A small isolated fringe should not consume
// the same budget as a whole curtain of hair behind the ears.
function contours(fibers,bake,look,vertexBudget,size){
  const {centers}=bake.rig.frames
  const groups=bake.clusters.groups,locks=groups.map((group,id)=>{
    const end=(id+1)*N*3
    const x=centers[end-3],y=centers[end-2],z=centers[end-1]
    const outside=group.filter(i=>!fibers.inner?.[i]).length
    const score=Math.sqrt(group.length)+Math.sqrt(outside)
    const section=y<1.53&&z>0?(x<0?0:1):2
    // Reserve cards for locks sweeping across the forehead. A distance
    // pass alone tends to omit these close, shorter clumps at the part.
    let fringe=0
    if(size>512&&y>1.55&&z>.035)for(let j=id*N*3;j<end;j+=3){
      const depth=centers[j+2]-scalpOrigin[2]
      if(Math.abs(centers[j])<.067&&centers[j+1]>scalpOrigin[1])fringe+=Math.max(0,depth-.055)
    }
    return {id,score,section,fringe}
  })
  const limit=Math.floor(vertexBudget/22)
  const chosen=new Set()
  for(let k=0;k<2;k++){
    const pool=locks.filter(l=>l.section===k).sort((a,b)=>b.score-a.score)
    for(const {id} of pool.slice(0,Math.floor(limit*.20)))chosen.add(id)
  }
  const fringe=locks.filter(l=>l.fringe>0).sort((a,b)=>b.fringe-a.fringe)
  for(const {id} of fringe.slice(0,Math.floor(limit*.16)))chosen.add(id)
  const remaining=locks.filter(l=>!chosen.has(l.id)).sort((a,b)=>b.score-a.score)
  // Spread detail over both sides of the silhouette using weighted
  // farthest-point sampling in root, mid and tip positions.
  const distances=new Float32Array(locks.length).fill(.025)
  function update(id){
    for(const a of remaining){
      let sum=0
      for(const station of [4,13,23]){
        const u=3*(a.id*N+station),v=3*(id*N+station)
        for(let i=0;i<3;i++)sum+=(centers[u+i]-centers[v+i])**2
      }
      distances[a.id]=Math.min(distances[a.id],sum)
    }
  }
  for(const i of chosen)update(i)
  while(chosen.size<limit&&remaining.length){
    let best=-1,score=-1
    for(const {id,score:s} of remaining){
      if(chosen.has(id))continue
      const value=s*(.001+Math.sqrt(distances[id]))
      if(value>score){best=id;score=value}
    }
    if(best<0)break
    chosen.add(best)
    update(best)
  }
  const selection={...bake.clusters,groups:groups.map((g,i)=>chosen.has(i)?g:[])}
  return buildCards({...fibers,cut:look.groom.cut},selection,bake.rig.frames,
    {vertexBudget,size,minRows:9,contourOnly:true,widthScale:.92,diameter:.00017})
}

// Use fixed entry names. Project titles are data, never paths.
export async function gamePackage(bake,fibers,look,name,options={}){
  const {target='mobile',progress=()=>{}}=options
  if(!['mobile','portable','console'].includes(target))throw Error('Invalid game export target.')
  const locks=bake.clusters.groups.length
  if(!locks||bake.rig.frames.centers.length!==locks*3*N||fibers.out.length!==fibers.ids.length*N*3||
    bake.fiberLocks.length!==fibers.ids.length)throw Error('Rebuild the locks for this hairstyle before exporting.')
  const clip=clipFor(locks,options)
  const manifest={version:1,name:String(name),units:'metres',up:'+Y',forward:'+Z',pivot:'scalp centre',
    originInPortrait:scalpOrigin,attachment:'whole scene to head socket',motion:{name:clip.name,
      sample:clip.sample,frames:clip.count,fps:clip.fps,duration:(clip.count-1)/clip.fps,
      space:'head relative',loop:clip.loop},source:{fibers:fibers.ids.length,locks},levels:[]}
  const files={'README.txt':strToU8(readme)}
  includeHairNotice(files,look.groom,undefined,look.assetId)
  if(target!=='mobile'){
    const {portraitGlb}=await import('./game-portrait.js')
    progress('Baking high-detail cards and fine hairs')
    const {level,bytes}=await portraitGlb(bake,fibers,look,clip)
    manifest.version=2
    manifest.target=target
    manifest.levels.push(level)
    files['portrait.glb']=bytes
    const about=`For close shots, portrait.glb carries a full set of fitted ribbons and
individual detail strands with a skinned animation. Keep the two transparent
layers in the exported order. A stock glTF 2.0 player can load the asset.
Directional highlights use KHR_materials_anisotropy where supported.
The Near, Mid and Crowd levels below target smaller projected heads.
`
    let native=''
    if(target==='console'){
      if(!options.playerLicense)throw Error('The playback module license is unavailable.')
      const {portraitArchive}=await import('./portrait-bake.js')
      progress('Baking lock movement, contact and surface detail')
      const result=portraitArchive(bake,fibers,look,{...options,clipName:clip.name,fps:clip.fps,loop:clip.loop})
      manifest.portrait=result.info
      Object.assign(files,result.files)
      files['LICENSE.txt']=strToU8(options.playerLicense)
      native=`Use portrait.bin with the included player or shader integration for the
closest match to the editor. See Portrait.txt. Use portrait.glb for standard
glTF playback. Draw only one of the two close-up representations at once.

LICENSE.txt covers Humanoit's playback code and shaders. The exported
assets retain their own terms.

`
    }
    files['README.txt']=strToU8(native+about+'\n'+readme)
    progress('Preparing the three smaller game levels')
  }
  const cores=await gameCores(fibers,bake.rig.frames)
  for(const {name:id,minHeadPixels,budget,size} of levels){
    const core=cores[id],vertexBudget=budget-core.lockIds.length
    const cards=size?contours(fibers,bake,look,vertexBudget,size):null
    if(size>512)frameFringe(cards,core)
    else if(cards)cards.strength=midCoverage(cards,core)
    const rig=size?gameRig(bake,clip,id==='near'):null
    const coreTextureSize=size?size/2:128,directionSize=cards?.atlas.mips[0]?.size??size
    const file=id+'.glb',vertices=core.lockIds.length+(cards?.lockIds.length??0)
    if(vertices>budget)throw Error('Exceeded game hair vertex budget')
    const glb=gameGlb({bake,fibers,look,core,cards,rig})
    files[file]=glb
    manifest.levels.push({id,file,minHeadPixels,budget,vertices,triangles:(core.indices.length+(cards?.indices.length??0))/3,
      coreVertices:core.lockIds.length,cards:cards?.cards.length??0,primitives:size?2:1,animatedJoints:rig?rig.bones.length-1:0,
      animation:rig?clip.name:null,textureSize:size||coreTextureSize,coreTextureSize,directionSize,textures:size?3:1,
      textureBytesRGBA8BaseLevel:4*(size*size+directionSize**2+coreTextureSize**2),bytes:glb.length})
  }
  files['manifest.json']=strToU8(JSON.stringify(manifest,null,2))
  progress('Packing the game files')
  const bytes=zipSync(files,{level:1})
  if(bytes.length>(target==='mobile'?32:64)*1024*1024)
    throw Error('Game pack exceeds the viewer size limit. Choose a shorter animation or a smaller export target.')
  return bytes
}
