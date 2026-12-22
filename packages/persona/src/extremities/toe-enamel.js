import {DataTexture,LinearFilter,LinearMipmapLinearFilter,RepeatWrapping} from 'three'

// A seamless height field in the plate frame. One tile covers 24 mm on
// every toe. The longer correlation along the growth axis is based on
// profilometry (PMID 29394012). Only slopes affect lighting, never albedo.
const size=128
function field(x,y,w,h){
  const i=Math.floor(x),j=Math.floor(y)
  const ramp=t=>t*t*(3-2*t)
  const u=ramp(x-i),v=ramp(y-j)
  function hash(a,b){
    let n=Math.imul(a&(w-1),73856093)^Math.imul(b&(h-1),19349663)
    n=Math.imul(n^(n>>>16),0x7feb352d)
    return (n^(n>>>15))/2147483648
  }
  return ((1-u)*hash(i,j)+u*hash(i+1,j))*(1-v)+((1-u)*hash(i,j+1)+u*hash(i+1,j+1))*v
}

function buildMaps(){
  const normal=new Uint8Array(size*size*4),finish=new Uint8Array(normal.length)
  const relief=new Float32Array(size*size)
  for(let i=0;i<relief.length;i++){
    const x=(i%size)/size,y=Math.floor(i/size)/size
    const drift=.52*field(x*4,y*2,4,2)
    const grain=field(x*64+drift,y*4,64,4)
    const wear=field(x*8,y*8,8,8)
    relief[i]=grain+.66*field(x*32+drift,y*2,32,2)+.17*field(x*64,y*64,64,64)
    // The metal channel stays neutral so the same texture can serve
    // both standard glTF channels without recombining image sources.
    finish.set([255,Math.round(218+22*wear+14*grain),255,255],i*4)
  }
  const at=(x,y)=>relief[(x&(size-1))+size*(y&(size-1))]
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const dx=.044*(at(x-1,y)-at(x+1,y)),dy=.044*(at(x,y-1)-at(x,y+1))
    const scale=127.5/Math.hypot(dx,dy,1)
    normal.set([Math.round(127.5+dx*scale),Math.round(127.5+dy*scale),Math.round(127.5+scale),255],4*(y*size+x))
  }
  return {normal,finish}
}

// Only the small immutable byte arrays persist. All ten plates of a figure
// share one pair of GPU textures, released with the last plate of that figure.
let pixels
export function enamelMaps(){
  pixels??=buildMaps()
  function texture(data){
    const map=new DataTexture(data,size,size)
    map.minFilter=LinearMipmapLinearFilter
    map.magFilter=LinearFilter
    map.generateMipmaps=true
    map.wrapS=map.wrapT=RepeatWrapping
    map.needsUpdate=true
    return map
  }
  const normalMap=texture(pixels.normal),roughnessMap=texture(pixels.finish)
  return {normalMap,roughnessMap,metalnessMap:roughnessMap}
}

// Diffuse light travels through keratin to the vascular bed and back.
// Transmission falls exponentially and favors longer wavelengths (PMID
// 32533856). The effective RGB coefficients include scatter, in mm^-1.
// They are artistic parameters, not measured spectrophotometric values.
export function bedResponse(bed,scatter,thickness,load){
  const path=2*thickness
  const mix=(v,k,loss,blanch)=>k+(v*(1+load*blanch)-k)*Math.exp(-loss*path)
  return bed.setRGB(
    mix(bed.r,scatter.r,.35,.035),
    mix(bed.g,scatter.g,.55,.28),
    mix(bed.b,scatter.b,.73,.24))
}
