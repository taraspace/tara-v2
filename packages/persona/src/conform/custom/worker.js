// Receive the first pack message before instantiateCustom loads the solver.
import '../../platform/pack-reader.js'
import {instantiateCustom} from './runtime.js'
let app
self.onmessage=async({data:{id,init,run,estimate,align}})=>{
  try{
    if(init){
      globalThis.conformRoot=init.root
      app=await instantiateCustom(init)
    }
    const send=progress=>postMessage({id,progress},progress.positionsCm?[progress.positionsCm.buffer]:[])
    const value=run?await app.run(run,send):estimate?app.estimate(...estimate):align?await app.align(align):null
    const arrays=value?Object.values(value).filter(ArrayBuffer.isView):[]
    postMessage({id,value},arrays.map(a=>a.buffer))
  }catch(error){postMessage({id,error:error.message})}
}
