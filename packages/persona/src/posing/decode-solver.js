import {gunzipSync} from 'fflate'

export function decodeSolver({drivers,twists,count,packed}){
  const blob=gunzipSync(Uint8Array.from(atob(packed),c=>c.charCodeAt(0)))
  return {drivers,twists,count,packed,
    rows:new Uint16Array(blob.buffer,blob.byteOffset,count),
    columns:new Uint16Array(blob.buffer,blob.byteOffset+count*2,count),
    basis:new Float32Array(blob.buffer,blob.byteOffset+count*4,count*16)}
}
