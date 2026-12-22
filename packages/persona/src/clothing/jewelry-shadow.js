import {CanvasTexture,Matrix4,RepeatWrapping} from 'three'
import {mandrelRadius as R} from '../content/accessories.js'
import {jewelryPattern} from './jewelry-design.js'

// Cosine-weighted angular span of the underside and nearest rim to each
// side of a point on the skin, in unrolled pattern coordinates.
export function bandOcclusionAt(bands,y,{height,gap}){
  let low=0,high=0
  for(const band of bands){
    const d=Math.abs(y-band.y)-band.width/2
    if(d<=0){
      const x=y-band.y+band.width/2,z=band.width-x
      low=Math.max(low,.5*x/Math.hypot(x,gap+.01))
      high=Math.max(high,.5*z/Math.hypot(z,gap+.01))
    }else{
      const far=d+band.width
      const block=.5*(far/Math.hypot(far,gap)-d/Math.hypot(d,height+gap))
      if(y<band.y)high=Math.max(high,block)
      else low=Math.max(low,block)
    }
  }
  return Math.min(.98,low+high)
}

// The studio shadow bias is larger than the metal's thickness. Project a
// soft contact mask from the same pattern, without baking it into the skin.
function contactMap(designs){
  const canvas=document.createElement('canvas'),size=designs.length>16?128:256
  canvas.width=1024
  canvas.height=size*designs.length
  const c=canvas.getContext('2d')
  c.strokeStyle='white'
  for(const [i,design] of designs.entries()){
    c.save()
    c.beginPath()
    c.rect(0,i*size,canvas.width,size)
    c.clip()
    c.setTransform(canvas.width/(168*Math.PI),0,0,-size/168,canvas.width/2,size*(i+.5))
    jewelryPattern(design,(path,width,closed)=>{
      c.beginPath()
      for(const [x,y] of path)c.lineTo(x,y)
      if(closed)c.closePath()
      for(const [extra,strength] of [[13,.035],[10,.07],[8,.12],[6,.18],[4,.24],[2,.38],[0,1]]){
        c.lineWidth=width+extra
        c.globalAlpha=strength
        c.stroke()
      }
    })
    if(design.bandShadow){
      // Mix into the existing atlas tile. A paired item can have different
      // radii, so the conversion from millimetres is specific to this side.
      const {strength}=design.bandShadow
      c.setTransform(1,0,0,1,0,0)
      c.globalCompositeOperation='destination-in'
      c.globalAlpha=(1-strength)*design.contactShade
      c.fillRect(0,i*size,canvas.width,size)
      c.globalCompositeOperation='lighter'
      for(let j=0;j<size;j++){
        const y=R-2*R*(j+.5)/size
        c.globalAlpha=strength*bandOcclusionAt(design.bands,y,design.bandShadow)
        c.fillRect(0,i*size+j,canvas.width,1)
      }
    }
    c.restore()
  }
  const map=new CanvasTexture(canvas)
  map.wrapS=RepeatWrapping
  map.flipY=false
  return map
}
export function jewelryShadows(material){
  const count={value:0},transforms={value:[]},mask={value:null}
  const inverse=new Matrix4(),rows={value:1}
  let keys=[]
  material.addEventListener('dispose',()=>mask.value?.dispose())
  function update(group){
    // Only worn designs occupy atlas space, including multiple saved revisions.
    const atlas=new Map(),designs=[]
    let i=0
    for(const layer of group.children){
      const pattern=layer.accessoryKey
      if(!layer.visible||!pattern)continue
      for(const mesh of layer.children){
        const {bandShadow,contactShade}=mesh
        const key=bandShadow?.key??pattern
        if(!atlas.has(key)){
          atlas.set(key,designs.length)
          designs.push(bandShadow?{...layer.accessoryPattern,bandShadow,contactShade}:layer.accessoryPattern)
        }
        const m=transforms.value[i]??=new Matrix4()
        m.multiplyMatrices(mesh.projection,inverse.copy(mesh.matrix).invert())
        // Keep the unused homogeneous row for mask offset and attenuation.
        m.elements[3]=atlas.get(key)
        m.elements[7]=bandShadow?1:contactShade
        i++
      }
    }
    count.value=i
    if(keys.length!==designs.length||keys.some((key,j)=>atlas.get(key)!==j)){
      keys=[...atlas.keys()]
      rows.value=designs.length||1
      mask.value?.dispose()
      mask.value=i?contactMap(designs):null
    }
    const slots=material.defines.JEWELRY_SLOTS??0
    if(i>slots||!i&&slots){
      if(i){
        const n=2**Math.ceil(Math.log2(i))
        material.defines.JEWELRY_SLOTS=n
        while(transforms.value.length<n)transforms.value.push(new Matrix4())
      }else delete material.defines.JEWELRY_SLOTS
      material.needsUpdate=true
    }
  }
  function compile(shader){
    // Three reuses the most recently compiled uniform table on program cache
    // hits. Keep bindings live across variants, declaring the sampler only
    // when worn so the plain skin program uses no extra texture unit.
    Object.assign(shader.uniforms,{jewelryCount:count,jewelryToLocal:transforms,jewelryMask:mask,jewelryRows:rows})
    if(!material.defines.JEWELRY_SLOTS)return
    shader.vertexShader='varying vec3 wearPosition;\n'+shader.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\nwearPosition=position;')
    shader.fragmentShader=`
      varying vec3 wearPosition;
      uniform int jewelryCount;
      uniform float jewelryRows;
      uniform mat4 jewelryToLocal[JEWELRY_SLOTS];
      uniform sampler2D jewelryMask;
    `+shader.fragmentShader.replace('#include <opaque_fragment>',`
      float shadeMetal=0.;
      for(int j=0;j<jewelryCount;j++){
        mat4 m=jewelryToLocal[j];
        vec3 p=(m*vec4(wearPosition,1.)).xyz;
        if(abs(p.y)>.92 || dot(p.xz,p.xz)>1.75)continue;
        vec2 uv=vec2(.5+atan(p.x,p.z)/6.2831853,(m[0].w+.5-p.y*.5)/jewelryRows);
        float shadow=textureLod(jewelryMask,uv,0.).a*m[1].w;
        shadeMetal=max(shadeMetal,shadow*(1.-smoothstep(1.13,1.32,length(p.xz))));
      }
      outgoingLight*=1.-shadeMetal;
      #include <opaque_fragment>
    `)
  }
  return {update,compile}
}
