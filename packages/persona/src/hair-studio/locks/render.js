import * as T from 'three'
import {keyVector} from '../../studio/rig-light.js'
import {origin,size} from '../contact.js'
import {scalpOrigin} from '../scalp-field.js'
import {fitHeadwear} from '../headwear.js'
import {N,defaultAccent} from '../curves.js'
import {rootDefaults} from '../root-pigment.js'
import {transportFrames} from './frames.js'
import {followCurlAxes,maxFan} from './friction.js'
import {neutralSheen} from './optics.js'
import {supportWidth,supportHeight,supportBytes} from './support.js'
import {detailSections} from './render-sections.js'
import {cardGeometry,detailGeometry,dyeBindings,depthOrder} from './render-geometry.js'
import {cardVertex,cardFragment,detailVertex,detailFragment,shadowVertex,shadowFragment} from './render-shaders.js'

function dataMap(data,w,h,format=T.RGBAFormat,type=T.UnsignedByteType){
  const tex=new T.DataTexture(data,w,h,format,type)
  tex.needsUpdate=true
  return tex
}
function atlasMap(atlas,key){
  const tex=dataMap(atlas[key],atlas.size,atlas.size)
  tex.magFilter=tex.minFilter=T.LinearFilter
  if(atlas.mips?.length){
    // Manually supplied, gutter-safe levels, including the base. Three
    // limits immutable WebGL2 storage to the number of supplied levels.
    tex.mipmaps=[atlas,...atlas.mips].map(m=>({data:m[key],width:m.size,height:m.size}))
    tex.minFilter=T.LinearMipMapLinearFilter
    tex.anisotropy=4
  }
  return tex
}

// One frame palette shared by all three draws. Preserve the exact rest
// basis on reset, and reuse the working arrays throughout playback.
function framePalette(rest){
  const centers=rest.centers.slice(),twist=new Float32Array(centers.length/3)
  const data=new Float32Array(twist.length*12)
  const texture=dataMap(data,3*N,twist.length/N,T.RGBAFormat,T.FloatType)
  let moving=null,active=rest
  function upload(frame,fan){
    const {normals,binormals,tangents,centers}=active=frame
    const encoded=fan instanceof Uint8Array
    let slip=0
    for(let i=0,k=0,s=0;i<centers.length;i+=3,k+=12,s++){
      const spread=fan?fan[s]*(encoded?maxFan/255:1):0
      // When a lock bends in the plane, its inner rail has a shorter
      // arc. Integrate the change in turning angle to slide the material
      // along the tangent. Bound it at tight folds and keep roots exact.
      if(s%N===0)slip=0
      else if(frame!==rest){
        const kind=rest.kinds[(s/N)|0]
        if(kind!=='curl'&&kind!=='braid'){
          let turn=0
          for(let d=i;d<i+3;d++){
            turn+=(tangents[d]-tangents[d-3])*(normals[d]+normals[d-3])-
              (rest.tangents[d]-rest.tangents[d-3])*(rest.normals[d]+rest.normals[d-3])
          }
          slip=Math.max(-.45,Math.min(.45,.96*slip+.5*turn))
        }
      }
      for(let j=0;j<3;j++){
        // The otherwise unit width column carries both shear and spread.
        // The other two columns retain the orthonormal lighting frame.
        data[k+j]=normals[i+j]*(1+spread)+tangents[i+j]*slip
        data[k+j+4]=binormals[i+j];data[k+j+8]=tangents[i+j]
        data[k+4*j+3]=centers[i+j]
      }
    }
    texture.needsUpdate=true
  }
  upload(rest)
  function applyMotion(delta,fan){
    if(!delta){
      if(active!==rest)upload(rest)
      return
    }
    if(delta.length!==twist.length*4||fan&&fan.length!==twist.length)throw Error('Lock count changed. Rebuild Dynamic.')
    for(let i=0,j=0;i<twist.length;i++,j+=3){
      for(let k=0;k<3;k++)centers[j+k]=rest.centers[j+k]+delta[4*i+k]
      twist[i]=delta[4*i+3]
    }
    followCurlAxes(rest,centers)
    moving=transportFrames(rest,centers,moving,twist)
    upload(moving,fan)
  }
  return {texture,applyMotion,get current(){return active}}
}

export function hybridHair(bake,fibers,scalp,contact,wispStart){
  const {cards,rig,optics}=bake
  const count=rig.parent.length
  if(!count||!cards.cards.length||bake.fiberLocks.length!==fibers.ids.length||
    rig.frames.centers.length!==count*N*3||optics.visibility.length!==count*N*4)
    throw Error('The fitted hairstyle and lock bake disagree.')
  const mesh=new T.Group()
  mesh.name='Hair Studio locks'
  const palette=framePalette(rig.frames)
  const card=cardGeometry(bake)
  const details=bake.exposure?detailSections(bake,fibers,contact,wispStart):detailGeometry(bake,fibers,contact)
  const detailLimit=details.order?.length??fibers.ids.length,step=details.step??(N-1)
  const dye=dyeBindings(bake,fibers,card,details),sort=depthOrder(cards,card)
  const skin=dataMap(scalp?.data??new Uint8Array(1),scalp?.w??1,scalp?.h??1,T.RedFormat)
  skin.magFilter=skin.minFilter=T.LinearFilter;skin.wrapS=T.RepeatWrapping
  const body=new T.Data3DTexture(contact?.data??new Uint8Array([255]),...(contact?size:[1,1,1]))
  body.format=T.RedFormat;body.magFilter=body.minFilter=T.LinearFilter;body.needsUpdate=true
  const sheet=()=>dataMap(new Uint8Array(supportBytes),supportWidth,supportHeight)
  const textures={framesMap:palette.texture,visibilityMap:dataMap(optics.visibility,N,count),
    arcMap:dataMap(rig.frames.arcLengths,N,count,T.RedFormat,T.FloatType),
    sheenMap:dataMap(optics.sheen??neutralSheen(count),N,count),
    supportA:sheet(),supportB:sheet(),
    coverageMap:atlasMap(cards.atlas,'coverage'),flowMap:atlasMap(cards.atlas,'flow'),
    skinRadius:skin,bodyField:body,detailPath:details.texture,...details.maps}
  const uniforms={}
  for(const [key,value] of Object.entries({...textures,checkScalp:!!scalp,checkBody:!!contact,
    checkSupport:false,supportMix:0,hairCover:new T.Vector4(),
    rootDye:new T.Color(),rootSpan:new T.Vector2(-1,0),
    skinOrigin:new T.Vector3(...scalpOrigin),fieldOrigin:new T.Vector3(...origin),fieldSize:new T.Vector3(...size),
    power:1,density:1,opticalScale:1,viewportHeight:1,detailCount:detailLimit,detailStride:1,curveDetail:1,
    influence:details.selection?.influence,showLocks:false,
    tint:new T.Color(),accent:new T.Color(),sun:new T.Vector3(0,1,0),finish:new T.Vector4()}))uniforms[key]={value}

  function layer(name,geometry,vertexShader,fragmentShader,order,transparent){
    const material=new T.ShaderMaterial({name,uniforms,vertexShader,fragmentShader,
      transparent,depthWrite:!transparent,side:T.DoubleSide,forceSinglePass:true})
    const node=new T.Mesh(geometry,material)
    node.name=name
    node.frustumCulled=false
    node.renderOrder=order
    mesh.add(node)
    return node
  }
  const core=layer('Lock coverage',card,cardVertex,cardFragment,2,false)
  core.material.defines.SOLID=1
  core.castShadow=true
  core.customDepthMaterial=new T.ShaderMaterial({name:'Lock shadow',uniforms,side:T.DoubleSide,
    vertexShader:shadowVertex,fragmentShader:shadowFragment})
  const fringe=layer('Lock fringe',card,cardVertex,cardFragment,3,true)
  const detail=layer('Fine hairs',details.geometry,detailVertex,detailFragment,4,true)
  if(details.selection)for(const layer of [core,fringe,detail])layer.material.defines.SECTIONS=1
  const orientation=new T.Matrix4()
  const stats={locks:count,cards:cards.cards.length,cardTriangles:card.index.count/3,
    detailLimit,detailCount:0,detailSections:0,triangles:0,frameBytes:palette.texture.image.data.byteLength}
  const viewport=new T.Vector4(),center=new T.Vector3()
  core.onBeforeRender=(renderer,scene,camera)=>{
    const height=uniforms.viewportHeight.value=renderer.getCurrentViewport(viewport).w
    center.fromArray(scalpOrigin).applyMatrix4(mesh.matrixWorld).applyMatrix4(camera.matrixWorldInverse)
    const diameter=.1*height*camera.projectionMatrix.elements[5]/
      (camera.isOrthographicCamera?1:Math.max(.01,-center.z))
    let n
    if(details.selection){
      const m=orientation.multiplyMatrices(camera.matrixWorldInverse,mesh.matrixWorld).elements
      const level=Math.max(0,Math.min(18,Math.ceil((184-diameter)/4)))
      const stride=level?2:1
      uniforms.curveDetail.value=T.MathUtils.smoothstep(diameter,184,265)
      stats.detailStride=uniforms.detailStride.value=stride
      details.geometry.setDrawRange(0,6*step/stride)
      n=details.selection.select(m[2],m[6],m[10],level,uniforms.checkSupport.value)
      stats.detailCount=details.selection.fiberCount
      stats.detailSections=details.selection.blockCount
      stats.contactSections=details.selection.bendCount
      // Coverage belongs to the fitted bundle. The diameter slider only
      // affects the fine fibers, even for very light, fine blonde styles.
      uniforms.opticalScale.value=.39
    }else{
      // A stable prefix of fine hairs fades in over the last 15% of the
      // current budget. Keep the motion and all painted IDs unchanged.
      // When the artist turns off the fill pass, the fine hairs are the
      // whole hairstyle. Retain enough to cover a distant silhouette.
      const minimum=2400*(1-T.MathUtils.smoothstep(uniforms.density.value,0,.32))
      const target=Math.min(stats.detailLimit,Math.max(minimum,(diameter-55)*6+
        4900*T.MathUtils.smoothstep(diameter,200,600)))
      n=Math.ceil(target)
      uniforms.detailCount.value=target
      uniforms.opticalScale.value=.39-.18*target/stats.detailLimit
      stats.detailCount=n
    }
    details.geometry.instanceCount=n
    // The atlas caps base opacity at 254/255. Below this optical depth
    // even its densest texel cannot reach the opaque threshold.
    const drawCore=uniforms.opticalScale.value*uniforms.density.value>=.45
    card.setDrawRange(0,drawCore?card.index.count:0)
    stats.triangles=(drawCore?2:1)*stats.cardTriangles+n*details.geometry.drawRange.count/3
    sort(mesh,camera,palette.current.centers)
  }
  core.onAfterRender=()=>card.setDrawRange(0,card.index.count)

  let live=null,playback=false
  function useSupport(a,b,t=0){
    if(!a){
      uniforms.checkSupport.value=false
      uniforms.supportMix.value=0
      details.geometry.setDrawRange(0,6*step)
      return
    }
    if(a.length!==supportBytes||b&&b.length!==supportBytes||!Number.isFinite(t)||t<0||t>1)
      throw Error('Invalid moving hair support. Rebuild Dynamic.')
    // The decoder recycles and transfers frame buffers. Keep our own
    // snapshot through subsequent orbit frames and WebGL context restores.
    textures.supportA.image.data.set(a)
    textures.supportA.needsUpdate=true
    if(b&&t>0){
      textures.supportB.image.data.set(b)
      textures.supportB.needsUpdate=true
    }
    uniforms.checkSupport.value=true
    uniforms.supportMix.value=b?t:0
    if(!details.selection&&details.hasSpans)details.geometry.setDrawRange(0,6*(step+1))
  }
  function useSurface(field){
    live=field&&field!==contact?field:null
    const surface=live??contact
    if(surface){
      Object.assign(body.image,{data:surface.data,width:size[0],height:size[1],depth:size[2]})
      body.needsUpdate=true
    }
    uniforms.checkBody.value=!!live||!!contact&&!playback
  }
  function update(look,dynamic=false){
    fitHeadwear(uniforms.hairCover.value,look.hairCover)
    playback=dynamic
    // Dynamic already includes moving garment contacts. Applying the
    // stationary torso field as well would pin hair to the initial pose.
    uniforms.checkBody.value=!!live||!!contact&&!dynamic
    const s=look.groom,clay=look.shade==='clay'||look.shade==='rig'
    keyVector(uniforms.sun.value,look).normalize()
    uniforms.power.value=2**(look.exposure||0)*(.45+.55*(look.keyPower??100)/100)
    uniforms.density.value=(s.coverage??100)*.01
    uniforms.tint.value.set(clay?'#aaa8ae':look.hairColor)
    uniforms.accent.value.set(clay?'#aaa8ae':s.accent??defaultAccent)
    uniforms.rootDye.value.set(clay?'#aaa8ae':s.rootColor??rootDefaults.rootColor)
    uniforms.rootSpan.value.set(s.strandDetail===true?(s.rootLength??0)*.001:-1,(s.rootFeather??rootDefaults.rootFeather)*.001)
    // Surface lighting uses the lock frame. Radius controls the projected
    // coverage of the thin details, independently of the card fill.
    const radius=details.selection?.0000021*s.width:
      .0000021*Math.min(s.width,39)+.00000039*Math.max(s.width-39,0)
    uniforms.finish.value.set(radius,.01*s.gloss,.01*s.roots,.01*s.tips)
    dye(s)
  }
  function setDebug(mode){
    uniforms.showLocks.value=mode==='Locks'
  }
  function dispose(){
    mesh.removeFromParent()
    for(const item of [core,fringe,detail])item.material.dispose()
    core.customDepthMaterial.dispose()
    for(const tex of Object.values(textures))tex.dispose()
    card.dispose();details.geometry.dispose()
    mesh.clear()
  }
  return {mesh,uniforms,update,applyMotion:palette.applyMotion,dispose,setDebug,useSurface,useSupport,stats,
    get frames(){return palette.current}}
}
