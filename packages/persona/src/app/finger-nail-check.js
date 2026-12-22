import {fingerNailGroup} from '../extremities/finger-nails.js'
import {fingerNailOverlaps} from '../extremities/finger-nail-overlap.js'

const pending=new WeakMap()
const label=name=>(name.endsWith('_l')?'Left ':'Right ')+name.split('_')[0]

export function checkFingerNails(stage,output){
  pending.get(stage)?.()
  const {body,mesh,geometry}=stage.figure
  const hits=fingerNailOverlaps(body,geometry.attributes.position.array,fingerNailGroup(mesh))
  output.classList.toggle('overlap',!!hits?.length)
  if(!hits)output.textContent=stage.look?.shade==='wire'
    ?'Leave wireframe view to check raised fingernails.'
    :'Enable raised fingernails under Hands → Shape → Nails.'
  else output.textContent=hits.length?'Overlap detected · '+hits.map(label).join(' · '):'No nail overlaps detected.'

  // A result applies to one pose. The next figure update only clears it.
  function clear(){
    output.textContent=''
    output.classList.remove('overlap')
    stage.onUpdate.delete(clear)
    pending.delete(stage)
  }
  pending.set(stage,clear)
  stage.onUpdate.add(clear)
}
