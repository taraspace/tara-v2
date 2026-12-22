import {pipelinePicker} from './pipeline-dialog.js'
import {studioTint} from '../studio/base-layer.js'
import {viewportPages} from './settings/pages.js'
import {settingsSession} from './settings/session.js'
import {button,div,titleRow} from './ui.js'

// Viewport edits share the application settings fields and Save semantics.
// Keep incomplete edits while switching tools and release unsaved previews
// when a different object takes the selection.
export function viewportProperties(ctx){
  let session,undock
  return {
    key:'viewport',title:'Viewport',icon:'Monitor',
    undockSettings(){return undock()},
    release(){session?.cancel()},
    render(watch){
      const panel=div('viewport-settings')
      const picker=pipelinePicker(ctx,watch)
      let live,dirty=false,busy=false
      const state=()=>[ctx.s.camera,ctx.stage.camera.aspect,ctx.stage.cropGate,ctx.ruler,ctx.allBones,ctx.motion.template,ctx.motion.fullTake,studioTint]
      function mount(){
        live=state()
        dirty=false
        session=settingsSession(ctx)
        const cancel=button('Cancel',()=>{session.cancel();mount()},'','secondary')
        const save=button('Save viewport settings',async()=>{
          if(busy)return
          busy=true
          panel.inert=true
          try{await session.save();mount()}
          catch(error){ctx.error(error)}
          finally{busy=false;panel.inert=false}
        },'Save','primary')
        const actions=div('viewport-actions',cancel,save)
        actions.hidden=true
        const pages=viewportPages(ctx,session.draft,(key,value)=>{
          dirty=true
          session.change(key,value)
          dirty=pages.some(page=>page.fields.some(session.dirty))
          actions.hidden=!dirty
        })
        const fields=div('pad stack',titleRow('Advanced'),picker,pages.flatMap(page=>[titleRow(page.title),page.content]))
        fields.oninput=e=>{
          if(e.target.type==='number'){dirty=true;actions.hidden=false}
        }
        panel.replaceChildren(fields,actions)
        // Move pending edits into the full dialog. There must never be two
        // viewport forms with independent previews or competing saves.
        undock=()=>{
          busy=true
          const changes={}
          for(const key of pages.flatMap(page=>page.fields)){
            if(session.dirty(key))changes[key]=session.draft[key]
          }
          session.cancel()
          panel.replaceChildren()
          return {changes,restore(){busy=false;if(panel.isConnected)mount()}}
        }
      }
      mount()
      watch(()=>{
        if(!dirty&&!busy&&state().some((value,i)=>value!==live[i]))mount()
      })
      return panel
    }
  }
}
