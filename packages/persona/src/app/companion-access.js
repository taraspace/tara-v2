import {attr,button,div,h,icon,span} from './ui.js'

// The same instructions stay available inside a modal and above an open
// workspace. The browser owns its prompt and site controls.
export function accessNotice(access,signal){
  const title=h('h3')
  const hint=h('p')
  const controls=attr(span('access-controls',icon('SlidersHorizontal')),{'role':'img','aria-label':'site controls'})
  const steps=h('ol','access-steps',
    h('li','','Click ',controls,' beside ',h('strong','',location.hostname),' in the address bar.'),
    h('li','','Turn on ',h('strong','','Apps on device'),'. If you don’t see it, open ',h('strong','','Site settings'),
      ' and set it to ',h('strong','','Allow'),'.'))
  const action=button('Request access',request,'','primary')
  const message=attr(div('access-message',title,hint),{role:'status','aria-atomic':'true'})
  const notice=div('companion-access',div('access-heading',icon('TriangleAlert'),message),steps,action)
  let busy=false,tried=false
  function render(){
    notice.hidden=!access.needed
    if(notice.hidden)return
    title.textContent=access.denied?'Access to Companion is blocked':'Allow access to Companion'
    hint.textContent=access.denied?
      (tried?'Access is still blocked. Check this site’s permissions.':'Allow this site to reach apps on your computer.'):
      busy?'Choose Allow in the prompt near the address bar.':
      tried?'No prompt? Follow the steps below.':
      'Humanoit needs permission to reach Companion on this computer. Choose Allow when your browser asks.'
    notice.classList.toggle('can-request',!access.denied&&!tried)
    action.disabled=busy
    action.lastElementChild.textContent=busy?'Waiting…':access.denied?'Check again':tried?'Try again':'Request access'
  }
  async function request(){
    busy=true
    render()
    const denied=access.denied
    await access.request(signal)
    if(signal.aborted)return
    busy=false
    tried=denied===access.denied
    render()
  }
  access.watch(()=>{
    tried=false
    render()
  },signal)
  render()
  return notice
}
