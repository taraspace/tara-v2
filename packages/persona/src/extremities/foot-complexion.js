// A local, native-UV field. RGB is signed relative pigmentation, A is
// signed microrelief. Only the verified package reader provides bytes.
export const complexionSize=1024
let pixels
export function installFootComplexion(buffer,size=complexionSize){
  if(!(buffer instanceof ArrayBuffer)||![1024,2048].includes(size)||buffer.byteLength!==4*size**2)
    throw Error('Invalid fitted complexion. Reopen the foot study to retry.')
  pixels=new Uint8Array(buffer)
}
export function footComplexion(detail){
  return detail?.left?.studySkin>0||detail?.right?.studySkin>0?pixels:undefined
}
