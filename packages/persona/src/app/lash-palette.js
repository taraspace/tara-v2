import {Color} from 'three'
import {lashColor} from '../portrait/lash-color.js'

// Preview the two natural pigments before dye. Use a perceptual ramp on the
// swatch so the dark shades stay distinguishable. The controls themselves
// still map linearly from pointer position to the saved material settings.
export function lashPalette(size){
  const pixels=new Uint8ClampedArray(size*size*4)
  const color=new Color(),DyeColor=[1,1,1]
  for(let x=0;x<size;x++){
    const Melanin=color.setScalar(x/(size-1)).convertSRGBToLinear().r
    for(let y=0;y<size;y++){
      const rgb=lashColor({Melanin,Redness:y/(size-1),DyeColor})
      const hex=color.fromArray(rgb).getHex(),i=4*(y*size+x)
      pixels[i]=hex>>16
      pixels[i+1]=(hex>>8)&255
      pixels[i+2]=hex&255
      pixels[i+3]=255
    }
  }
  return pixels
}

let preview
export function lashPaletteURL(){
  if(preview)return preview
  const size=128,canvas=document.createElement('canvas')
  canvas.width=canvas.height=size
  canvas.getContext('2d').putImageData(new ImageData(lashPalette(size),size,size),0,0)
  return preview=canvas.toDataURL()
}
