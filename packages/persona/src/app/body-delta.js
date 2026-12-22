import {component} from './ui.js'

// Shared by the Params and Blend tools. Only snapshots, imported geometry and
// non-empty blends can contain a difference from the statistical body model.
export function bodyDelta(ctx){
  return component(ctx,{id:'bodyDelta',label:'Body delta',min:0,max:1,step:.01,default:1},s=>s,{
    tip:'Strength of the fitted vertex and joint offsets. 0 uses the underlying model. 1 keeps the authored surface.',
    ends:ctx.showEnds,continuous:true,
    disabled:()=>ctx.fixed||!ctx.activeFile||ctx.activeFile.exactFit,
    range:true
  })
}
