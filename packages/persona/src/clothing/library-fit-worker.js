import {fitLibraryPiece} from './library-fit.js'

let fitting
self.onmessage=({data:{session,item,stretch,positions}})=>{
  if(session)fitting={...session,support:{triangles:session.body.triangles}}
  const input=positions?{...fitting,frame:{...fitting.frame,positions}}:fitting
  const result=fitLibraryPiece(input,item,stretch)
  const buffers=[...Object.values(result.cut),result.base,result.contacts]
    .filter(ArrayBuffer.isView).map(a=>a.buffer)
  self.postMessage(result,buffers)
}
