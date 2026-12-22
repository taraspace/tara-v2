import {scanDistance} from './scan-error.js'
self.onmessage=({data})=>{
  try{
    const value=scanDistance(data.positionsCm,data.target,data.fitTriangles)
    self.postMessage({value},[value.mm.buffer])
  }catch(e){self.postMessage({error:e.message})}
}
