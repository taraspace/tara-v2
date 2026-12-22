import {anchors} from './surface.js'

// The worker and offline preview share a 900 px orthographic image.
// A report from an older editor has no orientation or file digest.
export function readMarks(input,{turn,sha256}){
  if(!input?.marks||Array.isArray(input.marks)||Object.keys(input.marks).length!==anchors.length)
    throw Error('Choose a face fit report with seven marks.')
  if(input.sha256!==undefined&&input.sha256!==sha256)
    throw Error('The saved marks do not match this mesh. Choose the original mesh and report.')
  if((input.turn??0)!==turn)throw Error('Turn the mesh to the saved orientation before loading marks.')
  const marks={}
  for(const [id,label] of anchors){
    const xy=input.marks[id]
    if(!Array.isArray(xy)||xy.length!==2||xy.some(v=>!Number.isFinite(v)||v<0||v>=900))
      throw Error('Invalid mark · '+label)
    marks[id]=xy.slice()
  }
  return marks
}
