// Chrome calls access to 127.0.0.1 “Apps on device”. The separate
// local-network permission covers other devices and cannot tell us this.
export function companionAccess(probe){
  const events=new EventTarget()
  let status,state,checking
  // Loopback previews do not cross an address space boundary. Chrome
  // can still report "prompt" there even though no prompt is possible.
  const local=typeof location==='undefined'||/^(?:127(?:\.\d+){3}|\[::1\]|(?:.*\.)?localhost)$/i.test(location.hostname)
  function update(){
    if(state===status.state)return
    state=status.state
    events.dispatchEvent(new Event('change'))
  }
  async function query(){
    if(local||!navigator.permissions?.query)return
    try{
      const next=await navigator.permissions.query({name:'loopback-network'})
      status?.removeEventListener?.('change',update)
      status=next
      status.addEventListener?.('change',update)
      update()
    }catch{} // Unsupported browsers still use ordinary Companion detection.
  }
  function refresh(){
    return checking??=query().finally(()=>{checking=null})
  }
  const ready=refresh()
  if(!local&&typeof window!=='undefined'){
    window.addEventListener('focus',()=>{if(status)refresh()})
    document.addEventListener('visibilitychange',()=>{if(status&&!document.hidden)refresh()})
  }
  return {
    ready,
    get needed(){return state==='prompt'||state==='denied'},
    get denied(){return state==='denied'},
    get unknown(){return !local&&!status},
    watch(fn,signal){events.addEventListener('change',fn,{signal})},
    async request(signal){
      // Only an explicit click can ask. Never send a grant, open the
      // pairing popup, or infer permission denial from a network error.
      if(state==='prompt'){
        try{await probe(AbortSignal.any([signal,AbortSignal.timeout(60000)]))}catch{}
      }
      await refresh()
    }
  }
}
