import pkg from '../../package.json' with {type:'json'}
import {attr,div,h,span,tool,toggle} from './ui.js'

export function showAbout(){
  const dialog=attr(h('dialog','window about-window'),{'aria-label':'About Humanoit'})
  const close=()=>dialog.close()
  const logo=attr(h('img'),{src:'./humanoit.png',width:48,height:48,alt:''})
  const credits=attr(h('a','','Licenses and credits'),{
    href:'./licenses/index.html',target:'_blank',rel:'noopener'
  })
  dialog.append(
    div('modal-top',h('h2','','About Humanoit'),tool('X','Close dialog',close)),
    div('modal-main',
      div('about-brand',logo,div('',h('strong','','Humanoit Editor'),span('','Version '+pkg.version))),
      h('p','','Create and animate 3D characters in your browser. Shape faces and bodies, style hair and clothing, and preview motion in one workspace.'),
      div('about-technology',credits)))
  dialog.onclose=()=>dialog.remove()
  dialog.onclick=e=>{
    if(e.target!==dialog)return
    const r=dialog.getBoundingClientRect()
    if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)close()
  }
  document.body.append(dialog)
  dialog.showModal()
}
