import {CommandError} from './errors.js'

// Runtime-only rendering controls. These never change the character or project.
export function perfState(ctx){
  return ctx.perfState??={pixelRatio:ctx.stage.renderer.getPixelRatio(),shadows:true,quality:'full',adaptive:false}
}

function rendererInfo(ctx){
  const {renderer}=ctx.stage,state=perfState(ctx)
  const info=renderer.info
  return {
    pixelRatio:renderer.getPixelRatio(),devicePixelRatio:globalThis.devicePixelRatio??1,
    drawCalls:info.render.calls,triangles:info.render.triangles,
    geometries:info.memory.geometries,textures:info.memory.textures,
    shadows:renderer.shadowMap.enabled,quality:state.quality
  }
}

function benchmark(ctx,frames){
  const {stage}=ctx
  const samples=[]
  for(let i=0;i<frames;i++){
    const t=performance.now()
    stage.render()
    samples.push(performance.now()-t)
  }
  const totalMs=samples.reduce((a,b)=>a+b,0)
  const msPerFrame=totalMs/frames
  return {frames,totalMs,msPerFrame,fps:msPerFrame>0?1000/msPerFrame:0}
}

function getPerf(ctx,{frames}){
  return {
    stats:ctx.perf?.report?.()??{},
    renderer:rendererInfo(ctx),
    benchmark:benchmark(ctx,frames)
  }
}

function setPerformance(ctx,args){
  const state=perfState(ctx),{renderer}=ctx.stage
  if(args.pixelRatio!==undefined){
    state.pixelRatio=args.pixelRatio
    renderer.setPixelRatio(args.pixelRatio)
  }
  if(args.shadows!==undefined){
    state.shadows=args.shadows
    renderer.shadowMap.enabled=args.shadows
  }
  if(args.quality!==undefined)state.quality=args.quality
  if(args.adaptive!==undefined)state.adaptive=args.adaptive
  if(ctx.stage?.perf)ctx.stage.perf.adaptive=state.adaptive
  return {pixelRatio:renderer.getPixelRatio(),shadows:renderer.shadowMap.enabled,quality:state.quality,adaptive:state.adaptive}
}

export function run(ctx,name,args,{signal}={}){
  signal?.throwIfAborted?.()
  switch(name){
    case 'humanoit_get_perf':return getPerf(ctx,args)
    case 'humanoit_set_performance':return setPerformance(ctx,args)
    default:throw new CommandError('Unknown performance operation.')
  }
}
