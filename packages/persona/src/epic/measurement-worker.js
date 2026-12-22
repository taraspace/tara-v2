import {readEpic} from './archive.js'
import {createNativeBody} from './native.js'
import {createShape} from './shape.js'

let native,gesture,fitter
self.onmessage=async({data})=>{
  try{
    if(data.root){
      const body=await readEpic({root:data.root})
      const shape=createShape(body)
      native=await createNativeBody(body,{shape})
      fitter=shape.fitter
      gesture=undefined
      self.postMessage({ready:true})
      return
    }
    const {id,prior,initial,targets,stableFat}=data
    const follow=gesture===id
    let raw,anchor
    if(stableFat){
      // Changing Fat alone must retain the exact starting body, including
      // any saved solution. A moving tape needs a new anchor for its pins.
      const {27:fat,...pins}=targets
      const start=data.anchor?native.evaluate(prior,pins,{initial:data.anchor,solve:false}):
        native.evaluate(prior,pins)
      const restore=initial=>native.evaluate(prior,targets,{initial,solve:false})
      raw=fitter.adjustFat(start,fat,pins,restore).raw
      anchor=start.raw
    }else{
      raw=native.evaluate(prior,targets,{follow,initial:follow?undefined:initial,solve:true}).raw
    }
    gesture=id
    self.postMessage({id,targets,raw,anchor},[raw.buffer])
  }catch(error){
    self.postMessage({error:error.message})
  }
}
