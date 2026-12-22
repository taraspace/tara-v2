// Procedural anterior iris. Distances are fractions of the iris radius.
// The shader stretches the annulus from 1/4 to 1 as the pupil changes.
import {TAU,random,sat,smooth,lerp,bell} from './surface.js'

export const fibreSize=512

// Seed, angular bundles, collar radius, cleft depth, furrows, curl, contrast.
// Keep these in the same order as the nine saved iris choices.
const patterns=[
  [803,  73,.53,.98,.62,.54,1.00],
  [491,  98,.44,.76,.39,.81,1.10],
  [207,  95,.56,.85,.84,.38, .89],
  [749, 133,.51,.54,.91,.32,1.14],
  [983,  48,.54,.91,.58,.98,1.05],
  [567, 111,.48,.94,.31,.21,1.20],
  [193,  87,.52,.88,.75,.71, .95],
  [351,  27,.43,.26,.12,.17, .87],
  [637, 158,.47,.72,.88,.62, .92]
]
function tissue(pattern){
  const spec=patterns[pattern-1]
  if(!spec)throw Error('Invalid iris pattern.')
  const [seed,bundles,collar,depth,furrows,curl,contrast]=spec
  const next=random(seed),table=Float32Array.from({length:32768},()=>2*next()-1)

  // Wrap the azimuth before interpolation. The radial coordinates need
  // independent phases, otherwise long stripes meet at the same radius.
  function noise(a,n,y){
    const x=(a+2)*n,ix=Math.floor(x),iy=Math.floor(y)
    const t=x-ix,r=y-iy,u=t*t*(3-2*t),v=r*r*(3-2*r)
    const row=iy*641,left=ix%n,right=left+1===n?0:left+1
    return lerp(lerp(table[(row+left)&32767],table[(row+right)&32767],u),
                lerp(table[(row+641+left)&32767],table[(row+641+right)&32767],u),v)
  }
  return (a,r,out,k)=>{
    // Radial muscle fans split underneath the collarette, then converge
    // towards the sphincter. Independent phases keep the rim irregular.
    const drift=noise(a,18,4*r)
    const phase=a+curl*(.009*drift+.003*noise(a,43,7*r)+.0011*noise(a,135,11*r))
    const ridge=collar+.067*noise(phase,17,9)+.044*noise(phase,57,8)+.022*noise(phase,122,9)
    const d=r-ridge-.016*noise(phase,210,4*r)
    const beam=noise(phase,bundles,5*r+11)
    const stretch=r+.089*beam
    const thread=noise(phase,233,8*r+20)+.55*noise(phase,376,r*11+33)
    const grain=noise(a,479,r*75+18)
    const opening=noise(phase,45,r*7+21)+.28*beam+.1*thread
    const pit=smooth(.06,.78,opening)*bell((d-.052)/.173)
    const lip=bell((d+.016*beam+.007*thread)/.022)
    const gate=bell((stretch-.64)/.42)
    const rim=smooth(.78,1,r)
    const fold=58*r+1.7*noise(a,13,29)+.5*beam
    const groove=smooth(.54,.73,r)*bell((Math.cos(fold)-1)/.26)*furrows
    const pigment=noise(phase,23,r*2+18)
    const border=smooth(-.058,.105,d+.043*thread+.026*beam)
    const weave=noise(phase+.008*r,143,15*r+17)
    const twist=noise(phase-.022*r,197,12*r+6)
    const lace=bell((d+.046*beam+.018*weave)/.022)
    const filament=beam*.103+(thread*.17+grain*.105+weave*.113+twist*.105)*(.41+.59*gate)*depth
    const body=filament+(.25*lip+.18*lace-.28*pit)*depth-.098*groove+.075*gate-.14
    // RGB carries structure, occlusion and radial color blend. A is
    // layer height. The latter also supplies the corneal normal field.
    out[k]=sat(.461+contrast*(.74*body+.054*pigment)-.076*rim+.055*border)
    out[k+1]=sat(.690+body*1.08-.32*rim+.062*border-.15*bell((r-.25)/.065))
    out[k+2]=sat(smooth(.20,1.03,r)+.065*pigment+.085*body)
    out[k+3]=sat(.5+body*1.42-.1*rim)
  }
}

const quantize=v=>Math.round(255*sat(v))
function fillRow(sample,fields,y,size){
  for(let x=0,k=y*size*4;x<size;x++,k+=4){
    const u=(2*x+1)/size-1,v=(2*y+1)/size-1
    const r=Math.sqrt(u*u+v*v)
    if(r<.18||r>1.01)continue
    sample(Math.atan2(v,u)/TAU,r,fields,k)
  }
}

// Build once per pattern, in short tasks so the editor can paint and
// respond to input. The full iris spans under 398 px of the 768 px
// globe texture. Generate at 512 px for subpixel sampling after rotation.
export async function irisFibres(pattern){
  const size=fibreSize,sample=tissue(pattern),pixels=size*size
  const fields=new Float32Array(4*pixels)
  let start=performance.now()
  for(let y=0;y<size;y++){
    fillRow(sample,fields,y,size)
    if(performance.now()-start>=8){
      await (globalThis.scheduler?.yield?.()??new Promise(resolve=>setTimeout(resolve,0)))
      start=performance.now()
    }
  }
  const data=new Uint8Array(7*pixels)
  for(let k=0,i=4*pixels;k<4*pixels;k+=4,i+=3){
    data[k]=quantize(fields[k])
    data[k+1]=quantize(fields[k+1])
    data[k+2]=quantize(fields[k+2])
    data[k+3]=255
    const h=fields[k+3]
    const dx=(k%(4*size)===0?h:fields[k-1])-((k+4)%(4*size)===0?h:fields[k+7])
    const dy=(fields[k+3-size*4]??h)-(fields[k+3+size*4]??h)
    const gain=.64/Math.sqrt(1+dx*dx+dy*dy)
    data[i]=quantize(.5+dx*gain)
    data[i+1]=quantize(.5+dy*gain)
    data[i+2]=quantize(h)
  }
  return data
}

const thumbnails=new Map()
export function irisPreview(pattern){
  if(thumbnails.has(pattern))return thumbnails.get(pattern)
  const size=96,canvas=document.createElement('canvas')
  canvas.height=canvas.width=size
  const ctx=canvas.getContext('2d'),image=ctx.createImageData(size,size)
  const fields=new Float32Array(size*size*4),sample=tissue(pattern)
  for(let y=0;y<size;y++)fillRow(sample,fields,y,size)
  for(let y=0,k=0;y<size;y++)for(let x=0;x<size;x++,k+=4){
    const r=Math.hypot(2*x+1-size,2*y+1-size)/size
    const v=(fields[k]*300+fields[k+1]*78-43)*smooth(.23,.26,r)*(1-smooth(.96,1,r))
    image.data[k]=image.data[k+1]=image.data[k+2]=v
    image.data[k+3]=255
  }
  ctx.putImageData(image,0,0)
  const src=canvas.toDataURL()
  thumbnails.set(pattern,src)
  return src
}
