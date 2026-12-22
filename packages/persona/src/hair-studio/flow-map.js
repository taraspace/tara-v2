// Keep a grayscale copy of the color map for strand direction estimation.
// The native solver uses at most 1024 pixels on the long edge in this mode.
// UVs belong to triangle corners even where geometric vertices are welded.
export function packFlowMap(image,coords){
  if(coords.some(t=>!Number.isFinite(t)||t<-.00001||t>1.00001))return
  const scale=Math.min(1,1024/Math.max(image.width,image.height))
  const width=Math.max(1,Math.round(image.width*scale)),height=Math.max(1,Math.round(image.height*scale))
  const canvas=document.createElement('canvas')
  canvas.width=width;canvas.height=height
  const ctx=canvas.getContext('2d')
  ctx.drawImage(image,0,0,width,height)
  const pixels=ctx.getImageData(0,0,width,height).data
  const gray=new Uint8Array(width*height)
  for(let i=0,k=0;i<gray.length;i++,k+=4)
    gray[i]=Math.round(.2126*pixels[k]+.7152*pixels[k+1]+.0722*pixels[k+2])
  const uv=Uint16Array.from(coords,t=>Math.round(Math.max(0,Math.min(1,t))*65535))
  return {width,height,gray,uv}
}

export function validFlowMap({width,height,gray,uv,coverage},indexCount){
  return (coverage===undefined||coverage instanceof Uint8Array&&coverage.length===indexCount/3)&&
    Number.isInteger(width)&&width>0&&width<=1024&&Number.isInteger(height)&&height>0&&height<=1024&&
    gray instanceof Uint8Array&&gray.length===width*height&&uv instanceof Uint16Array&&uv.length===2*indexCount
}

// Expand only the worker payload. Refitting and undo still need the original.
export function unpackFlowMap(map,indexCount){
  if(!validFlowMap(map,indexCount))throw Error('Invalid hair flow map.')
  const {width,height,gray,uv}=map
  const rgba8=new Uint8Array(gray.length*4)
  for(let i=0,k=0;i<gray.length;i++,k+=4){
    rgba8[k]=rgba8[k+1]=rgba8[k+2]=gray[i]
    rgba8[k+3]=255
  }
  return {triangleUv:Float32Array.from(uv,t=>t/65535),baseColorTex:{width,height,rgba8}}
}
