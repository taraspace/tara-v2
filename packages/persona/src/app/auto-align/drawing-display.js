import {animeAttachment} from '../../portrait/anime.js'

// The preview replaces the original face. Project that same geometry for
// scoring, including the neck joint, without changing the editable mesh.
export function drawingDisplay(body,state){
  if(!body.head||state.look.renderStyle!=='anime'||!state.look.animeFace||state.look.shade!=='studio')return
  const rig=animeAttachment(body)
  const parts=[]
  let vertices=body.vertexCount
  const indices=Array.from(rig.triangles)
  rig.group.traverseVisible(o=>{
    if(!o.isMesh||!o.material.visible)return
    const g=o.geometry,p=g.attributes.position
    const n=g.index?.count??p.count,first=g.drawRange.start
    for(let i=first;i<Math.min(n,first+g.drawRange.count);i++)
      indices.push(vertices+(g.index?g.index.getX(i):i))
    parts.push({object:o,start:vertices*3})
    vertices+=p.count
  })
  const positions=new Float32Array(3*vertices)
  const projected={positions}
  let last
  function visible(m){
    // A model reuses its internal pose buffers. Cache only consecutive
    // views of the very same evaluation, never across separate fits.
    if(last===m)return projected
    rig.update(m,state.look)
    positions.set(rig.surface(m).positions)
    rig.group.updateMatrixWorld(true)
    for(const {object,start} of parts){
      const a=object.geometry.attributes.position.array,e=object.matrixWorld.elements
      for(let i=0;i<a.length;i+=3){
        const x=a[i],y=a[i+1],z=a[i+2]
        positions[start+i]=e[0]*x+e[4]*y+e[8]*z+e[12]
        positions[start+i+1]=e[1]*x+e[5]*y+e[9]*z+e[13]
        positions[start+i+2]=e[2]*x+e[6]*y+e[10]*z+e[14]
      }
    }
    last=m
    return projected
  }
  visible.triangles=Uint32Array.from(indices)
  visible.dispose=rig.dispose
  return visible
}
