import {createLipPreview} from './preview.js'

// Only the posed mesh is rendered, with no trace or reference images. The
// synthetic horizontal line defines the framing convention for every card.
export async function renderLipThumbnail(ctx,state){
  const sampler=await createLipPreview(ctx,state)
  try{
    const pixels=await sampler.render(state.head,{}, {upper:[[0,0],[1,0]]})
    const canvas=Object.assign(document.createElement('canvas'),{width:pixels.width,height:pixels.height})
    canvas.getContext('2d').putImageData(pixels,0,0)
    const thumb=Object.assign(document.createElement('canvas'),{width:288,height:162})
    const g=thumb.getContext('2d')
    g.imageSmoothingQuality='high'
    g.drawImage(canvas,0,18,640,360,0,0,288,162)
    return thumb.toDataURL('image/jpeg',.9)
  }finally{sampler.dispose()}
}
