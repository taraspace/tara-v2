import {eyeOverlays} from './eye-accessories.js'
import {inheritSource} from '../studio/material-slots.js'
import {eyeKeys} from './eye-settings.js'
import {periocular} from './periocular.js'
import * as T from 'three'
import {follower,sat} from './surface.js'
import {createAccents} from './accents.js'
import {pigmentation} from './pigment.js'
import {eyes} from './eyes.js'
import {hair} from './hair.js'
import {articulation} from './articulation.js'
import {attachments} from './attachment.js'
import {browStyle} from './brows.js'

/**
 * Portrait accessories fitted to Humanoit's welded neutral template.
 * Add group to the figure, then call update(posed, options) before drawing.
 * A true return means the linear RGB multiplier tint changed in place.
 * Hair choices are bun, crop and none. The frame range runs from -1 to +1.
 * Both skin and hairColor are linear THREE.Color values.
 */
export function createPortrait(data,closure){
  const group=new T.Group()
  group.name='Portrait'
  const follow=follower(data.anchor,group)
  const pigment=pigmentation(data.anchor)
  const finish=createAccents(data.anchor,pigment)
  const socket=periocular(data,finish)
  // The two faces share the same skull follower. Hair and Hair Studio
  // must stay on that follower when the illustrated face takes over.
  const face=new T.Group()
  face.name='Creator face'
  group.add(face)
  const eye=eyes(data,face)
  const classic=new T.Group()
  classic.name='Classic hair'
  group.add(classic)
  const groom=hair(data,classic)
  const surfaces=eyeOverlays(face)
  const articulate=articulation(face),attach=attachments(data,group)
  function setLids(head){
    if(closure)closure.set(head?.raw[head.layout.blinkLeft]??0,head?.raw[head.layout.blinkRight]??0)
  }
  let current
  function moveEyes(head,positions,pupil=0){
    follow(positions,head.anchor)
    setLids(head)
    eye.update(current.frame,current.options,head,pupil)
    articulate.update(head,current.options)
    surfaces.update(head,current.options)
    socket.update(head,false)
  }
  function update(m,options){
    // Small changes to the body frame score would regenerate every brow
    // strand and pigment mask. Keep the portrait style until release.
    const f=options.bodyEditing&&current?current.frame:sat(.5+.5*options.frame)
    const head=m.head??m.rest?.head
    follow(m.positions,head?.anchor)
    group.visible=options.mode!=='wire'
    setLids(head)
    current={frame:f,options,head}
    eye.update(f,options,head,m.preview?.pupil??0)
    groom.update(options)
    articulate.update(head,options)
    surfaces.update(head,options)
    const brow=browStyle(options,f,head?.brows)
    attach(head,brow,m.preview?.scalp)
    const dirty=finish.update(options,pigment.update(f,options.hair,brow.density*(1-brow.strength)),brow)
    return socket.update(head,dirty)
  }
  function dispose(){
    surfaces.dispose();articulate.dispose()
    groom.dispose()
    const materials=new Set(eye.materials)
    group.traverse(obj=>{
      obj.geometry?.dispose()
      if(obj.material)materials.add(obj.material)
    })
    for(const material of materials){
      material.map?.dispose()
      material.dispose()
    }
    group.removeFromParent()
    group.clear()
  }
  function previewEyes(look){
    if(!current||!inheritSource(look))return
    for(const key of eyeKeys)current.options[key]=look[key]
    eye.update(current.frame,current.options,current.head)
  }
  return {group,face,hair:classic,creatorHair:groom.group,tint:socket.tint,update,moveEyes,previewEyes,dispose}
}
