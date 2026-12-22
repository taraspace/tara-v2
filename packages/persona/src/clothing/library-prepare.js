import {createGarmentPrograms} from './garment-programs.js'
import {hasContacts,prepareContacts} from './contact.js'
import {createDynamics} from '../dynamics/engine.js'
import {libraryCache} from './library-cache.js'

// A second photo is loaded only if someone pauses on this card. Leave
// the original in place until the profile has decoded, even on a slow link.
function profileView(card){
  const front=card.querySelector('img')
  let profile,timer
  function show(){
    clearTimeout(timer)
    const ticket=timer=setTimeout(async()=>{
      if(!card.isConnected)return
      if(!profile){
        profile=new Image()
        profile.alt=''
        profile.src=front.src.replace(/\.webp$/,'-side.webp')
      }
      try{
        await profile.decode()
        if(timer===ticket&&front.isConnected)front.replaceWith(profile)
      }catch{if(timer===ticket)profile=null}
    },260)
  }
  function hide(){
    clearTimeout(timer)
    timer=null
    if(profile?.isConnected)profile.replaceWith(front)
  }
  return {show,hide}
}

// Fitting is speculative. Only a still-connected, explicitly chosen card
// gets to run the original undoable edit against the current project.
export function prepareLibrary(ctx){
  const capacity=Math.max(1,Math.min(4,(navigator.hardwareConcurrency||4)-1))
  const fits=libraryCache(undefined,capacity)
  let programs,stage,pending
  function clear(){
    pending?.card.removeAttribute('aria-busy')
    pending=null
    fits.clear()
    programs?.dispose()
    programs=stage=null
  }
  function shadersForStage(){
    if(stage!==ctx.stage){
      programs?.dispose()
      stage=ctx.stage
      programs=createGarmentPrograms(stage)
    }
    return programs
  }
  function connect(card,recipe){
    const apply=card.onclick
    const profile=profileView(card)
    let ready,timer
    function valid(project){
      return card.isConnected&&ctx.s===project&&ctx.tab==='Clothing'&&ctx.sub==='Library'&&!ctx.loading
    }
    function prepare(){
      if(ready)return ready
      const items=recipe().items.filter(item=>item.visible)
      const fresh=items.filter(item=>!ctx.s.wardrobe?.items.some(i=>i.id===item.id))
      // Start both before awaiting either. No garment IDs, motion bakes or
      // project state are committed by merely hovering over the library.
      const shaders=shadersForStage().warm(items)
      const {model}=ctx,body=ctx.runtime.root
      let work
      if(!ctx.motion.active&&!ctx.motion.dynamic){
        // The torn knit in Plum presses on a small area of the leg. Fit
        // against the same indentation, without advancing the live solver.
        const frame=hasContacts({items})?createDynamics(body,model).garments(
          model,ctx.s.dynamics,prepareContacts({items},undefined,model)):model
        work=fits.prepare(body,model,fresh,frame)
      }
      ready=Promise.all([work,shaders])
      return ready
    }
    function warm(){
      clearTimeout(timer)
      profile.show()
      timer=setTimeout(()=>{
        if(pending||!valid(ctx.s))return
        try{prepare().catch(()=>{ready=null})}catch{ready=null}
      },80)
    }
    card.onpointerenter=event=>{if(event.pointerType!=='touch')warm()}
    card.onpointerleave=card.onblur=()=>{
      clearTimeout(timer)
      profile.hide()
    }
    card.onfocus=()=>{if(card.matches(':focus-visible'))warm()}
    card.onclick=async()=>{
      clearTimeout(timer)
      if(pending?.card===card||!valid(ctx.s))return
      const project=ctx.s,request={card}
      pending?.card.removeAttribute('aria-busy')
      pending=request
      card.setAttribute('aria-busy','true')
      try{
        // Give the browser a chance to paint the selection before starting
        // a cold recipe. A card already prepared by hover can apply now.
        if(!ready)await new Promise(resolve=>requestAnimationFrame(()=>setTimeout(resolve,0)))
        if(pending===request&&valid(project))await prepare()
      }catch(error){
        // A blocked worker or missing driver extension must not make a
        // previously wearable piece inaccessible. Use the normal live fit.
        console.warn('Preparing clothing on demand.',error)
      }
      if(pending!==request)return
      card.removeAttribute('aria-busy')
      pending=null
      if(valid(project))apply()
    }
    return card
  }
  return {connect,read:fits.read,clear,warmStockings:items=>shadersForStage().warmStockings(items)}
}
