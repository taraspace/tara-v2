// Keep the initial screen independent of WebGL, character tables and the solver.
import './editor.css'
import {launcher} from './nixie/project-dialogs.js'

export function welcome(){
  return new Promise(resolve=>{
    launcher({closed:true,open:choice=>{
      resolve(choice)
      return true
    }})
  })
}
