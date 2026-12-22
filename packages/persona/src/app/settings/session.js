import {applyLanguage,currentLanguage} from '../i18n/editor-locale.js'
import {loadLocale} from '../i18n/locales.js'
import {currentCompanion} from '../../platform/companion.js'
import {pref,preference,savePreferences} from '../preferences.js'
import {baseColor,studioTint,previewLayers} from '../../studio/base-layer.js'
import {fillPipeline} from '../../studio/preview-pipelines.js'

// Keep the scope boundary explicit. Credentials never enter either snapshot.
export function settingsSession(ctx){
  const browser={
    language:currentLanguage(),
    hideResearchHair:preference('hideResearchHair'),
    toolsCollapsed:ctx.dom.gallery.classList.contains('collapsed'),
    toolsleftWidth:pref('toolsleftWidth',0),propertiesrightWidth:pref('propertiesrightWidth',0),
    units:ctx.units,showEnds:ctx.showEnds,ruler:ctx.ruler,allBones:ctx.allBones,
    routine:ctx.motion.template,'sitting.fullBake':ctx.motion.fullTake,
    studioOnePiece:studioTint,baseLayerColor:baseColor,textureSize:ctx.resolution,
    captureSize:preference('captureSize'),transparentPNG:preference('transparentPNG')
  }
  const companion=currentCompanion()
  const look=ctx.s.look??{}
  const fill={renderStyle:fillPipeline(look).id,animeFace:look.animeFace,pipelineSettings:look.pipelineSettings}
  const initial={...browser,rememberCompanion:companion?.remember,camera:ctx.s.camera,ranges:ctx.s.ranges,fill}
  const draft=structuredClone(initial)
  const dirty=key=>JSON.stringify(draft[key])!==JSON.stringify(initial[key])
  let previewed=false
  function preview(values){
    previewLayers(values.studioOnePiece,values.baseLayerColor)
    ctx.stage.figure.surface.refreshBaseTint()
    ctx.stage.reference?.figure.surface.refreshBaseTint()
    ctx.stage.render()
  }
  function change(key,value){
    draft[key]=value
    if(key==='studioOnePiece'||key==='baseLayerColor'){
      previewed=true
      preview(draft)
    }
  }
  function cancel(){
    if(previewed)preview(initial)
  }
  async function save(saveKeys){
    // Fetch the catalog before committing any browser preferences or API keys.
    const language=dirty('language')?await loadLocale(draft.language):null
    const changes={}
    for(const key of Object.keys(browser))if(dirty(key))changes[key]=draft[key]
    await savePreferences(changes,async()=>{
      const update=companion&&dirty('rememberCompanion')
      const previous=companion?.remember
      try{
        if(update&&await companion.setRemember(draft.rememberCompanion)!==draft.rememberCompanion)
          throw Error('Could not store Companion access in this browser.')
        if(saveKeys)await saveKeys()
      }catch(error){
        if(update)await companion.setRemember(previous)
        throw error
      }
    })
    if(language)applyLanguage(language)
    previewed=false
    // Only project edits participate in character Undo and Save project.
    const ranges=dirty('ranges'),camera=dirty('camera'),renderer=dirty('fill')
    for(const key of ['units','showEnds','allBones','ruler'])if(dirty(key))ctx[key]=draft[key]
    if(dirty('toolsCollapsed'))ctx.dom.gallery.classList.toggle('collapsed',draft.toolsCollapsed)
    if(dirty('toolsleftWidth'))ctx.dom.root.style.removeProperty('--left-width')
    if(dirty('propertiesrightWidth'))ctx.dom.root.style.removeProperty('--right-width')
    if(dirty('textureSize'))ctx.resolution=draft.textureSize
    if(dirty('routine'))ctx.motion.setRoutine(draft.routine,false)
    if(dirty('sitting.fullBake'))ctx.motion.setFullTake(draft['sitting.fullBake'])
    const panel=renderer||ranges||dirty('units')||dirty('showEnds')||(dirty('hideResearchHair')&&ctx.tab==='Hair')
    if(camera||ranges||renderer){
      ctx.edit(state=>{
        if(ranges)state.ranges=draft.ranges
        if(camera)state.camera=draft.camera
        if(renderer)for(const key of Object.keys(fill)){
          const value=draft.fill[key]
          if(value===undefined)delete state.look[key]
          else state.look[key]=value
        }
      },'commit',{scene:renderer,range:ranges,panel})
      if(camera){
        ctx.view.stop()
        ctx.stage.setOptics(ctx.s.camera)
        ctx.stage.setProjection(ctx.s.camera.ortho)
        ctx.updateView()
      }
    }else{
      if(panel)ctx.panel(true)
      if(panel||dirty('ruler')||dirty('allBones')||dirty('routine'))ctx.repaint()
    }
  }
  return {draft,dirty,change,save,cancel}
}
