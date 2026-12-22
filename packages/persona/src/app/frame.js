import {attr,button,div,h,pressed} from './ui.js'
import {propertyInspector} from './inspector.js'
import {handle} from './nixie/panels.js'
import {pref} from './preferences.js'

export const tabs=[['Body','UserRound'],['Face','ScanFace'],['Eyes','Eye'],['Hair','Scissors'],['Hands','Hand'],['Feet','Footprints'],['Style','Palette'],['Clothing','Shirt'],['Pose','PersonStanding'],['Dynamics','Activity'],['Animation','Play']]

export function sections(nav,engine,select){
  nav.replaceChildren()
  for(const [tab,ico] of [['Presets','Library'],...tabs]){
    if(engine==='momentum'&&!['Presets','Body','Style','Clothing','Pose'].includes(tab))continue
    const btn=button(tab,select?()=>select(tab):null,ico,'library-entry mode',tab)
    btn.dataset.id=tab
    btn.setAttribute('aria-label',tab)
    if(!select){
      btn.disabled=true
      pressed(btn,tab==='Body')
    }
    nav.append(btn)
  }
}

// The frame has no model imports. The editor binds its tools to these same
// panels after the character files are available.
let opening
export function editorFrame(ctx){
  const frame=opening??createFrame()
  if(!ctx){
    opening=frame
    return frame
  }
  opening=null
  frame.inspector.bind(ctx)
  frame.stage.replaceChildren()
  frame.editor.replaceChildren()
  frame.presetPane.hidden=false
  frame.root.classList.remove('opening')
  return frame
}

function createFrame(){
  const root=document.querySelector('#app')
  root.classList.add('pg-editor-shell')
  const header=h('header','topbar')
  const nav=attr(h('nav','library-rail mode-tabs'),{'aria-label':'Editor sections'})
  const editor=attr(div('tool-panel'),{'aria-label':'Tool controls',role:'region'})
  const presets=div('library-content')
  const presetPane=div('library-pane',presets)
  const gallery=attr(h('aside','gallery pg-particle-panel',nav,presetPane,editor),{'aria-label':'Character editor'})
  gallery.classList.toggle('collapsed',pref('toolsCollapsed',false))
  const inspector=propertyInspector()
  const stage=h('section','stage pg-scene')
  const shade=div('scrim')
  const layout=div('workspace',gallery,handle(root,gallery,true,'tools'),stage,handle(root,inspector.root,false,'properties'),inspector.root,shade)
  return {root,header,nav,editor,presets,presetPane,gallery,inspector,stage,shade,layout}
}
