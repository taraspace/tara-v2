import {Matrix4,Object3D} from 'three'
import {classicCut,hair} from './hair.js'
import {follower} from './surface.js'

// The procedural comb is evaluated in metres around its own scalp origin.
// Put the illustrated shell there, with the pole 110 mm above the origin.
// This preserves the comb's units for strands, wisps and bun thickness.
const size=.232
const toComb=new Matrix4().makeScale(size,size,size).setPosition(0,1.61-.526*size,.01+.014*size)
const fromComb=toComb.clone().invert()

function illustratedHair(rig,parent){
  const face=rig.head.geometry
  const anchor=face.attributes.position.clone().applyMatrix4(toComb).array
  const groom=hair({anchor,triangles:face.index.array},parent)
  groom.group.name='Illustrated hair'
  return groom
}

function setLocal(node,matrix){
  matrix.decompose(node.position,node.quaternion,node.scale)
  node.updateMatrix()
}

export function animeHair(body,portrait,studio,rig){
  const neutral=new Object3D(),followNeutral=follower(body.anchor,neutral)
  const relative=new Matrix4(),studioFit=new Matrix4(),identity=new Matrix4()
  let comb,classic=false,styled=false
  function present(active){
    portrait.creatorHair.visible=!(active&&classic)
    if(comb)comb.group.visible=active&&classic
    if(styled)setLocal(studio.root,active?studioFit:identity)
  }
  function update(m,options){
    const visible=rig.group.visible
    classic=visible&&classicCut(options.hair)
    const fitted=visible&&!classic&&studio.root.visible
    if(styled&&!fitted)setLocal(studio.root,identity)
    styled=fitted
    if(classic||styled){
      // Both roots live below the ordinary portrait follower. Cancel its
      // transform before following the head after neck clearance corrections.
      rig.group.updateMatrix()
      relative.copy(portrait.group.matrix).invert().multiply(rig.group.matrix)
      if(classic){
        comb??=illustratedHair(rig,portrait.hair)
        comb.update(options)
        setLocal(comb.group,relative.multiply(fromComb))
      }else{
        // Keep the groom, dynamics, support fields and authoring in their
        // original fitted frame. Apply only the change from rest to pose.
        followNeutral(m.restPositions,m.preview?.scalp?.anchor??m.head.anchor)
        studioFit.copy(rig.restMatrix).invert().multiply(neutral.matrix).premultiply(relative)
      }
    }
    present(true)
  }
  function dispose(){
    present(false)
    comb?.dispose()
    comb?.group.removeFromParent()
  }
  return {update,present,dispose}
}
