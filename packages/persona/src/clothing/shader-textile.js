import {DataTexture,LinearFilter,LinearMipmapLinearFilter,RepeatWrapping} from 'three'
import {textileDye} from './shader-twill.js'
import {isTextile} from './shader-settings.js'

// Each tile spans 32 yarns or 12 wales (16 courses). Store the gradient
// of the same heights as the exposure channel, with independent dye in A.
// The yarns average away in the mip chain, leaving the coarser dye in view.
function makeTile(shader){
  const knit=shader==='brushedKnit',twill=shader==='washedTwill'
  const size=256,columns=knit?12:32,rows=knit?16:32
  const at=(x,y)=>((y+size)%size)*size+(x+size)%size
  const height=new Float32Array(size*size)
  const pixels=new Uint8ClampedArray(size*size*4)
  let seed=0x74a2c9
  const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296)-.5
  const warp=Float32Array.from({length:columns},random)
  const weft=Float32Array.from({length:rows},random)
  const dye=textileDye(size,4,random)
  if(knit){
    // Short, brushed fibers overlap several stitches. Accumulate them
    // into the same map so the filaments filter with the underlying knit.
    for(let n=0;n<2600;n++){
      const x=random()*size,y=random()*size,tilt=random()*2.8,bend=random()*4
      const span=8+18*(.5+random())
      for(let p=0;p<span;p++){
        const angle=tilt+bend*p/span
        const k=at(Math.round(x+p*Math.sin(angle)),Math.round(y+p*Math.cos(angle)))
        dye[k]+=.72*Math.sin(Math.PI*p/span)
      }
    }
    for(let k=0;k<dye.length;k++)dye[k]-=.31
  }
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const a=(x+.5)*columns/size,b=(y+.5)*rows/size
    const i=Math.floor(a),j=Math.floor(b),u=a-i-.5,v=b-j-.5
    const k=at(x,y),fuzz=random(),drift=dye[k]
    let h,light
    if(knit){
      // Two slanting legs meet beneath the head of the previous loop.
      // Overlap adjacent courses across the turn at the base of each V.
      const side=Math.abs(u),t=v+.5
      const leg=side-.09-.30*t-.027*drift
      const crown=Math.exp(-38*leg*leg)
      const head=Math.exp(-40*(side-.38)**2-23*(t+.04)**2)
      const twist=Math.sin(15*t+19*side+4*warp[i])
      h=.62*crown+.42*head+.08*twist+.23*fuzz
      light=h-.38+.26*warp[i]+.35*fuzz+.21*drift
    }else{
      // Plain 1/1 alternates every intersection. In 3/1 twill, three
      // exposed indigo warp floats step over one pale weft on the bias.
      const over=twill?(i-j+columns)%4<3:(i+j)%2===0
      const across=over?u:v,along=over?v:u,thread=over?warp[i]:weft[j]
      const crown=Math.sqrt(Math.max(0,1-4*across*across))
      const twist=Math.cos(15*across+6.283*along+5*thread)
      const bend=twill?Math.cos((a-b-1)*Math.PI*.5):Math.cos(Math.PI*u)*Math.cos(Math.PI*v)
      h=.62*crown+.21*bend+.06*twist+.10*fuzz
      light=h-(twill?.49:.57)+.33*thread+.16*fuzz+(twill?(over?-.12:.36):0)
    }
    height[k]=h
    pixels[4*k+2]=127.5+175*light
    pixels[4*k+3]=127.5+74*drift
  }
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const k=at(x,y)
    pixels[4*k]=127.5+166*(height[at(x-1,y)]-height[at(x+1,y)])
    pixels[4*k+1]=127.5+166*(height[at(x,y-1)]-height[at(x,y+1)])
  }
  const tile=new DataTexture(new Uint8Array(pixels.buffer),size,size)
  tile.name=shader
  tile.wrapS=tile.wrapT=RepeatWrapping
  tile.minFilter=LinearMipmapLinearFilter
  tile.magFilter=LinearFilter
  tile.generateMipmaps=true
  tile.anisotropy=8
  tile.needsUpdate=true
  return tile
}

const tiles=new Map()
export function bindTextile(material,uniform,shader,precompile=false){
  const enabled=isTextile(shader)
  if(enabled!==!!material.defines.CLOTH_TEXTILE){
    if(enabled)material.defines.CLOTH_TEXTILE=1
    else delete material.defines.CLOTH_TEXTILE
    material.needsUpdate=true
  }
  const old=uniform.value
  if(precompile||old?.name===shader)return
  if(old){
    const entry=tiles.get(old.name)
    entry.users--
    if(!entry.users){
      tiles.delete(old.name)
      old.dispose()
    }
    uniform.value=null
  }
  if(enabled){
    if(!tiles.has(shader))tiles.set(shader,{tile:makeTile(shader),users:0})
    const entry=tiles.get(shader)
    entry.users++
    uniform.value=entry.tile
  }
}
