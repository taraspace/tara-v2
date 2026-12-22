// A display interval may contain many Three.js passes (shadows, post effects,
// reference cameras), or none at all when the on-demand preview is idle.
export function watchPreview(renderer,report){
  const {info}=renderer
  const autoReset=info.autoReset
  info.autoReset=false
  let request,start,last,pass,frames,peak,calls,triangles
  let lastDraw,intervals,activeMs
  function reset(){
    info.reset()
    pass=info.render.frame
    start=last=lastDraw=null
    frames=peak=intervals=activeMs=0
  }
  function tick(now){
    if(info.render.frame!==pass){
      pass=info.render.frame
      calls=info.render.calls
      triangles=info.render.triangles
      info.reset()
      // Measure between redraws, excluding the idle time before and after
      // a drag. Keep the previous draw across the reporting boundary.
      if(lastDraw!==null&&now>lastDraw){
        intervals++
        activeMs+=now-lastDraw
      }
      lastDraw=now
    }else if(lastDraw!==null&&now-lastDraw>=100){
      // Only a refresh without a draw can end a burst. A slow frame that
      // blocks animation callbacks still contributes its full duration.
      lastDraw=null
    }
    if(last===null)start=now
    else{
      frames++
      peak=Math.max(peak,now-last)
    }
    last=now
    const elapsed=now-start
    if(elapsed>=500){
      report({
        fps:frames*1000/elapsed,frame:elapsed/frames,peak,
        preview:activeMs?intervals*1000/activeMs:0,calls,triangles,
        geometries:info.memory.geometries,textures:info.memory.textures,programs:info.programs.length
      })
      start=now
      frames=peak=intervals=activeMs=0
    }
    request=requestAnimationFrame(tick)
  }
  reset()
  document.addEventListener('visibilitychange',reset)
  request=requestAnimationFrame(tick)
  return ()=>{
    cancelAnimationFrame(request)
    document.removeEventListener('visibilitychange',reset)
    info.autoReset=autoReset
    info.reset()
  }
}
