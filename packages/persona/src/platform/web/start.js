import {editorName} from '../../app/nixie/brand.js'
import {attr,button,div,h,icon,span} from '../../app/ui.js'
import {editorFrame,sections} from '../../app/frame.js'
import {bodyGroups} from '../../epic/ranges.js'
import '../../app/editor.css'
import '../../app/companion-access.css'
import './start.css'

function showFrame(entry){
  const loading=document.getElementById('loading')
  if(entry==='editor'){
    const {root,header,nav,editor,presetPane,stage,layout}=editorFrame()
    root.classList.add('opening')
    const brand=div('brand',attr(h('img'),{src:'./humanoit.png',alt:'',width:24,height:24}),
      editorName())
    const open=button('Open',()=>location.assign('./'),'FolderOpen','pg-app-btn','Open project')
    header.append(div('pg-app-tabs',brand,div('pg-app-actions',open)))
    sections(nav,'epic')
    presetPane.hidden=true
    editor.append(div('rail-title pg-panel-chrome',h('h2','',icon('UserRound'),'Body')),
      ...Object.keys(bodyGroups).map(label=>div('pg-module-head opening-group',icon('ChevronRight'),span('section-title',label))))
    stage.append(div('stage-top pg-scene-head',icon('Box'),span('','Viewport')),div('viewport'))
    root.replaceChildren(header,layout,loading)
  }
  const progress=loading.querySelector('progress'),message=loading.querySelector('[role=status]')
  const retry=button('Try again',null,'RefreshCw','primary')
  retry.hidden=true
  loading.append(retry)
  return {
    status(text){message.textContent=text},
    wait(text,label){
      retry.lastElementChild.textContent=label
      message.textContent=text
      progress.hidden=true
      retry.hidden=false
      retry.focus()
      return new Promise(resolve=>{
        retry.onclick=()=>{
          retry.hidden=true
          progress.hidden=false
          resolve()
        }
      })
    },
    ready(){retry.remove()}
  }
}

export async function openWebWorkspace(entry){
  const view=showFrame(entry)
  view.status('Loading Petite…')
  try{
    const {readComponent}=await import('../../character/direct.js')
    await readComponent('body')
    view.ready()
    return true
  }catch{
    await view.wait('Could not load the character files. Check the connection and try again.','Try again')
    location.reload()
    return false
  }
}
