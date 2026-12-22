import {Vector2,Vector3} from 'three'
import {smooth} from '../math/mesh.js'

// The welded visibility attribute belongs to a single figure, even when
// its draw mesh is expanded at UV seams. Share one response per foot
// with that figure's skin shader, leaving the packed shadow channels intact.
const responses=new WeakMap()
export function nailTransmission(visibility){
  if(!responses.has(visibility))responses.set(visibility,new Vector2())
  return responses.get(visibility)
}

// Short-range attenuation on the toe itself. The plate and its pad
// follow the same distal joint. Cache in the fitted frame, so another
// toe can never acquire this crevice even during contact.
export function nailContact({map,rest,origin,x,y,z,vertex,profile,shoulder,visibility,definition=0,span=0}){
  let last=0,field
  function sample(){
    const result=[],p=new Vector3()
    const rim=[]
    for(let j=0;j<profile.length;j++){
      const [u,t]=profile[j]
      const base=1-smooth(.04,.55,t)
      // The groove extends down each side but opens at the free edge.
      // A narrow plate has a smaller shadow footprint on the pad.
      const side=.40+.60*smooth(.25,.83,Math.abs(u))
      const reach=side*(1-smooth(.58,.96,t))*(.94+.87*span)
      const weight=base+definition*(reach-base)
      if(weight>0)rim.push({k:3*(shoulder+j),weight})
    }
    // A soft penumbra around the sides of a seated nail. Distances
    // include height so an extended plate cannot paint the pad below.
    const spread=.00177-definition*(.00055-.00010*span)
    function probe(i){
      p.fromArray(rest,3*i).sub(origin)
      const u=p.dot(x),v=p.dot(y),h=p.dot(z)
      let shade=0
      for(const {k,weight} of rim){
        const dx=vertex[k]-u,dy=vertex[k+1]-v,dz=vertex[k+2]-h
        const d2=dx*dx+dy*dy+dz*dz
        if(d2>7*spread*spread)continue
        const gain=.56+.44*smooth(-.00038,.0007,dz)
        shade=Math.max(shade,weight*gain*Math.exp(-d2/(spread*spread)))
      }
      if(shade>.001)result.push({i,shade})
    }
    map.mask.forEach(probe)
    map.pad.forEach(probe)
    return result
  }
  return amount=>{
    if(last===amount||visibility?.itemSize!==4)return
    field??=sample()
    for(const {i,shade} of field)visibility.setW(i,Math.min(1,shade*amount))
    visibility.needsUpdate=true
    nailTransmission(visibility)[map.side==='left'?'x':'y']=amount?definition:0
    last=amount
  }
}

// Apply visibility to the reflected light including clearcoat. Darkening
// the bed pigment alone leaves a bright outline on shaded side walls.
export function shadeNail(material){
  material.onBeforeCompile=shader=>{
    shader.vertexShader='attribute vec3 nailContact; varying vec3 vNailContact;\n'+shader.vertexShader
      .replace('#include <begin_vertex>','#include <begin_vertex>\nvNailContact=nailContact;')
    shader.fragmentShader='varying vec3 vNailContact;\n'+shader.fragmentShader
      .replace('#include <opaque_fragment>','outgoingLight*=exp(-vNailContact);\n#include <opaque_fragment>')
  }
}
