import {MathUtils,Vector3} from 'three'
import {N} from '../curves.js'
import {scalpOrigin} from '../scalp-field.js'
import {buildCards} from './cards.js'
import {portraitStrands} from './portrait-strands.js'
import {assembleGameGlb,lockPigment,png} from './game-glb.js'
import {gameRig} from './game-rig.js'

const budget=64000,size=2048,detailSize=128
const {smoothstep,clamp}=MathUtils
const byte=x=>clamp(Math.round(x*255),0,255)

// Roll the integrated extinction of the fitted strands into the color
// texture. The pigment field follows the measured fibers through the
// atlas, including where they fan out and cross.
function strandMaps(atlas,groom){
  const {coverage,flow}=atlas
  const depth=.55+.83*(groom.coverage??100)*.01
  // Limit the opacity of a single strip. Several layers still form
  // a dense core, but a crossing ribbon cannot erase the layers behind it.
  const opacity=Uint8Array.from({length:256},(_,i)=>byte(.62*Math.tanh((1-(1-i/255)**depth)/.62)))
  const base=new Uint8ClampedArray(coverage.length)
  for(let i=0;i<coverage.length;i+=4){
    base[i]=base[i+1]=base[i+2]=229+.27*(coverage[i+2]-128)+.38*(coverage[i+3]-128)+.08*(flow[i+3]-128)
    const t=coverage[i+1]/255
    base[i+3]=opacity[coverage[i]]*(.19+.81*smoothstep(t,0,.047))
  }
  const orientation=atlas.mips[0].flow
  const direction=new Uint8Array(orientation.length)
  for(let i=0;i<direction.length;i+=4){
    direction[i]=orientation[i+1];direction[i+1]=255-orientation[i]
    direction[i+2]=orientation[i+2];direction[i+3]=255
  }
  return [png(atlas.size,base,true),png(atlas.mips[0].size,direction)]
}

// Detail strokes have a feathered edge and a wider highlight there.
// U runs across the stroke, matching the tangent-space direction.
function strandEdge(){
  const data=new Uint8Array(detailSize**2*4),orientation=new Uint8Array(data.length)
  for(let i=0;i<data.length;i+=4){
    const u=(i/4%detailSize+.5)/detailSize
    data[i]=data[i+1]=data[i+2]=255
    const edge=smoothstep(Math.abs(2*u-1),.42,1)
    data[i+3]=byte(1-edge)
    orientation[i]=255;orientation[i+1]=128
    orientation[i+2]=byte(1-.54*edge);orientation[i+3]=255
  }
  return [png(detailSize,data,true),png(detailSize,orientation)]
}

function paintMesh(g,bake,look,{tint,pigment}){
  const {frames}=bake.rig,{groom}=look
  const detail=!!g.fiberIds,n=g.lockIds.length
  const lightness=smoothstep(Math.max(tint.r,tint.g,tint.b),.04,.58)
  const {visibility,sheen}=bake.optics??{}
  const positions=g.positions.slice(),normals=new Float32Array(3*n),colors=new Uint8Array(4*n)
  const tangents=new Float32Array(4*n),indices=new Uint16Array(g.indices)
  const v=new Vector3(),normal=new Vector3(),axis=new Vector3(),strand=new Vector3()
  for(let i=0;i<n;i++){
    const id=g.lockIds[i],station=id*N+g.stations[i],k=3*station,q=4*station
    for(let d=0;d<3;d++)positions[i*3+d]-=scalpOrigin[d]
    const x=positions[i*3],y=positions[i*3+1],z=positions[i*3+2]
    const t=detail?g.uv[2*i+1]:g.stations[i]/(N-1)
    normal.set(x,Math.max(0,y),z)
    if(normal.lengthSq()<1e-8)normal.set(0,1,0)
    normal.normalize()
    strand.fromArray(frames.tangents,k)
    if(detail){
      v.fromArray(g.normals,i*3)
      if(normal.dot(v)<0)v.negate()
      normal.lerp(v,.28).normalize()
    }
    axis.crossVectors(strand,normal)
    if(axis.lengthSq()<1e-9)axis.crossVectors(normal,Math.abs(normal.y)>.8?v.set(1,0,0):v.set(0,1,0))
    axis.normalize().toArray(tangents,4*i)
    tangents[4*i+3]=1
    normal.toArray(normals,3*i)
    const ao=visibility?(visibility[q]+visibility[q+1]+visibility[q+2]+visibility[q+3])/1020:1
    const light=sheen?.length ? .3*sheen[q+3]/255+.7*ao : ao
    const root=1-Math.min(.90,.018*(groom.roots??32))*(1-smoothstep(t,0,.23))
    const tip=(1+.004*(groom.tips??15)*smoothstep(t,.18,.88))*(1-.34*smoothstep(t,.38,.82))
    // Approximate pigment scattering and head bounce in vertex colors.
    // Direct highlights still respond to the host engine's lights.
    const crown=smoothstep(y,-.085,.075)
    const face=smoothstep(z,-.075,.055)
    const bounce=.925+.15*face+.155*crown
    const seed=detail?Math.sin(189.73*g.fiberIds[i]):Math.sin(27.81*id)
    const variation=detail ? 1+.19*seed : 1+.065*seed
    const color=pigment(id,t,frames.arcLengths[station],g.fiberIds?.[i])
      .multiplyScalar(Math.max(.08,root)*tip*variation*(.67+.47*light)*(detail?1:1.18)*bounce)
    const boost=1+lightness*(.26+.55*crown+.27*face)
    colors[4*i]=byte(1-Math.max(0,1-color.r)**boost)
    colors[4*i+1]=byte(1-Math.max(0,1-color.g)**boost)
    colors[4*i+2]=byte(1-Math.max(0,1-color.b)**boost)
    colors[4*i+3]=detail?byte(.74*Math.sqrt(g.weights[i])):byte(1-smoothstep(t,.90,1))
  }
  // Agree on the outward side of neighboring strips. Otherwise the
  // double-sided PBR normal can flip at the part or across an arch.
  for(let i=0;i<indices.length;i+=3){
    const a=indices[i]*3,b=indices[i+1]*3,c=indices[i+2]*3
    v.fromArray(positions,a)
    axis.fromArray(positions,b).sub(v)
    strand.fromArray(positions,c).sub(v)
    if(axis.cross(strand).dot(normal.fromArray(normals,a))<0){
      indices[i+1]=c/3;indices[i+2]=b/3
    }
  }
  if(!detail){
    // A portable BLEND mesh has no per-pixel depth sorting. Render the
    // oblique and buried layers first, then exposed ribbons. Keep each
    // continuous ribbon together to avoid seams at individual triangles.
    const order=[]
    for(const {indexStart,indexCount,first,columns} of g.cards){
      const row=6*(columns-1)
      let rank=0
      const center=(offset,point)=>point.fromArray(positions,offset)
        .lerp(normal.fromArray(positions,offset+3*(columns-1)),.5)
      for(let j=0;j<indexCount;j+=row){
        const k=(first+j/row*columns)*3,m=k+3*columns
        center(k,v)
        center(m,strand)
        axis.fromArray(positions,k).sub(normal.fromArray(positions,k+3*(columns-1)))
        normal.copy(v).lerp(strand,.5)
        normal.y=Math.max(0,normal.y)
        const distance=normal.length()
        const facing=Math.abs(axis.cross(strand.sub(v)).normalize().dot(normal.normalize()))
        // Favor outward-facing strips by up to one local scalp radius.
        rank+=distance+.076*facing
      }
      order.push({indexStart,indexCount,depth:rank*row/indexCount})
    }
    order.sort((a,b)=>a.depth-b.depth)
    const original=indices.slice()
    let offset=0
    for(const {indexStart,indexCount} of order){
      indices.set(original.subarray(indexStart,indexStart+indexCount),offset)
      offset+=indexCount
    }
  }
  return {positions,normals,tangents,colors,indices}
}

// Standalone, head-local copy of the fitted groom. The cards carry
// density and fine strokes break the silhouette. There is no volume mesh.
export async function portraitGlb(bake,fibers,look,clip){
  const cards=buildCards({...fibers,cut:look.groom.cut},bake.clusters,bake.rig.frames,
    {size,vertexBudget:34000,hybrid:true,minRows:11,widthScale:.94,diameter:.000155})
  const detail=portraitStrands(bake,fibers,{vertexBudget:budget-cards.lockIds.length,radius:.00015,guideWidths:look.groom.guideWidths})
  const meshes=detail.count?[cards,detail]:[cards]
  const rig=gameRig(bake,clip,true,{portrait:true})
  const paint=lockPigment(bake,fibers,look)
  const gloss=(look.groom.gloss??35)*.01
  const images=strandMaps(cards.atlas,look.groom)
  if(detail.count)images.push(...strandEdge())
  const bytes=assembleGameGlb(rig,({json,attribute,accessor,view})=>{
    json.extensionsUsed=['KHR_materials_anisotropy']
    json.samplers=[{wrapS:33071,wrapT:33071,minFilter:9987,magFilter:9729}]
    json.images=images.map((data,i)=>({name:['Fitted fibers','Highlight direction','Strand edge','Detail coherence'][i],
      mimeType:'image/png',bufferView:view(data)}))
    json.textures=images.map((_,source)=>({source,sampler:0}))
    for(const g of meshes){
      const fine=g===detail
      const {positions,normals,tangents,colors,indices}=paintMesh(g,bake,look,paint)
      const {joints,weights}=rig.bind(g)
      const attributes={POSITION:attribute(positions,3,false,true),NORMAL:attribute(normals,3),
        TANGENT:attribute(tangents,4),TEXCOORD_0:attribute(g.uv,2),COLOR_0:attribute(colors,4,true),
        JOINTS_0:attribute(joints,4),WEIGHTS_0:attribute(weights,4,true)}
      // Viewing the inside of a thin detail stroke over the crown
      // would put a second, dark strand over the front highlight.
      const material={name:fine?'Detail strands':'Fitted locks',alphaMode:'BLEND',doubleSided:!fine,
        pbrMetallicRoughness:{baseColorTexture:{index:fine?2:0},metallicFactor:0,roughnessFactor:.68-.315*gloss},
        extensions:{KHR_materials_anisotropy:{anisotropyStrength:.34+.46*gloss,anisotropyTexture:{index:fine?3:1}}}}
      json.meshes[0].primitives.push({attributes,indices:accessor(indices,1,34963),material:json.materials.push(material)-1})
    }
  })
  const vertices=meshes.reduce((s,g)=>s+g.lockIds.length,0)
  const triangles=meshes.reduce((s,g)=>s+g.indices.length/3,0)
  if(vertices>budget||triangles>90000||bytes.length>24*1024**2)throw Error('Portrait hair exceeds the GLB budget')
  const directionSize=cards.atlas.mips[0].size
  const level={id:'portrait',file:'portrait.glb',minHeadPixels:270,budget,vertices,triangles,
    coreVertices:0,cards:cards.cards.length,strokes:detail.count,primitives:meshes.length,animatedJoints:rig.bones.length-1,
    animation:clip.name,textureSize:size,coreTextureSize:0,directionSize,textures:images.length,
    textureBytesRGBA8BaseLevel:4*(size**2+directionSize**2+(detail.count?2*detailSize**2:0)),bytes:bytes.length}
  return {bytes,level}
}
