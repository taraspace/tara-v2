import {createGarmentPrograms} from '../clothing/garment-programs.js'

// Compile the current outfit after edits have settled, without competing with
// loading, playback, or a body-edit drag for the main thread and GPU.
export function createShaderWarmer(ctx){
  let programs,stage
  let timer=null,idle=null,idleNative=false
  let requested=false,running=false,disposed=false

  function clearIdle(){
    if(idle===null)return
    if(idleNative&&typeof cancelIdleCallback==='function')cancelIdleCallback(idle)
    else clearTimeout(idle)
    idle=null
  }
  function blocked(){
    return ctx.loading||ctx.motion?.active||ctx.pending&&ctx.bodyPreview
  }
  function forStage(){
    if(!programs||stage!==ctx.stage){
      programs?.dispose()
      programs=null
      stage=ctx.stage
      programs=createGarmentPrograms(stage)
    }
    return programs
  }
  async function warm(){
    idle=null
    if(disposed||!requested||running)return
    if(blocked()){
      requested=false
      return
    }
    requested=false
    running=true
    try{
      await forStage().warm(ctx.s?.wardrobe?.items??[])
    }catch(error){
      console.warn('Garment shader warming unavailable.',error)
    }finally{
      running=false
      // A warm cannot be cancelled midway. If another outfit change arrived,
      // coalesce it into one follow-up using the then-current wardrobe.
      if(requested&&!disposed)schedule()
    }
  }
  function queueIdle(){
    if(disposed||!requested||running||idle!==null)return
    if(blocked()){
      requested=false
      return
    }
    idleNative=typeof requestIdleCallback==='function'
    idle=idleNative?requestIdleCallback(warm,{timeout:1000}):setTimeout(warm,0)
  }
  function schedule(){
    if(disposed)return
    requested=true
    clearIdle()
    clearTimeout(timer)
    timer=setTimeout(()=>{
      timer=null
      queueIdle()
    },250)
  }
  function cancel(){
    requested=false
    clearTimeout(timer)
    timer=null
    clearIdle()
  }
  function dispose(){
    if(disposed)return
    disposed=true
    cancel()
    programs?.dispose()
    programs=stage=null
  }
  return {schedule,cancel,dispose}
}
