import {linearPng} from '../platform/linear-png.js'

// One periodic height field drives the entire tile. Use even counts and
// complete twill repeats so the yarn crossing order survives the wrap.
const size=256
function relief(weave,u,v){
  const x=2*Math.PI*u,y=2*Math.PI*v
  if(weave==='rib'){
    const ribs=Math.cos(8*x)
    const loops=Math.cos(16*y+1.6*Math.abs(Math.sin(4*x)))
    return .5+.30*ribs+.13*loops+.055*Math.cos(32*x+16*y)
  }
  const warp=.5+.5*Math.cos(16*x),weft=.5+.5*Math.cos(16*y)
  const over=weave==='twill'?.5+.5*Math.cos(4*(x-y)-Math.PI/4):.5+.5*Math.cos(8*x)*Math.cos(8*y)
  const twist=.045*Math.cos(32*x+32*y)
  return .08+.78*(warp*over+weft*(1-over))+twist
}

function image(pixels,channels=1){
  const bytes=linearPng(pixels,size,size,channels)
  let data=''
  for(let i=0;i<bytes.length;i+=8192)data+=String.fromCharCode(...bytes.subarray(i,i+8192))
  return 'data:image/png;base64,'+btoa(data)
}

export function textileMaps(weave,keys){
  const height=new Float32Array(size*size)
  const at=(x,y)=>((y+size)%size)*size+(x+size)%size
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    height[at(x,y)]=relief(weave,(x+.5)/size,1-(y+.5)/size)
  }
  const normal=new Uint8Array(height.length*3)
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    // PNG rows run down while OpenGL tangent +Y runs up.
    const dx=height[at(x-1,y)]-height[at(x+1,y)]
    const dy=height[at(x,y+1)]-height[at(x,y-1)]
    const scale=127.5/Math.hypot(dx,dy,1)
    const i=3*at(x,y)
    normal[i]=Math.round(127.5+dx*scale)
    normal[i+1]=Math.round(127.5+dy*scale)
    normal[i+2]=Math.round(127.5+scale)
  }
  // The shader multiplies dye and roughness. Keep crowns close to the
  // existing dye and reserve occlusion for the narrow inter-yarn gaps.
  const channels={
    normalMap:()=>image(normal,3),
    roughnessMap:()=>image(Uint8Array.from(height,h=>254-44*h)),
    occlusionMap:()=>image(Uint8Array.from(height,h=>255-65*(1-h)**3)),
    colorMap:()=>image(Uint8Array.from(height,h=>231+24*h))
  }
  return Object.fromEntries(keys.map(key=>[key,channels[key]()]))
}
