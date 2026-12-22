// The coordinator reports once a minute. A missed report gets one interval
// of grace. Never advance the revision or interrupt work to refresh the UI.
export const reportLifetime=120000
export function workActivity(node,now=Date.now()){
  if(node.job)return 'working'
  if(node.waiting)return 'queued'
  if(!node.reportedAt||now-node.reportedAt>=reportLifetime)return 'inactive'
  return 'working'
}

export function nodePhase(state,node,now){
  const {status}=node
  if(status==='approved'&&node.apparel?.draft)return 'acceptedDraft'
  if(state.paused&&['ready','working','review'].includes(status))return 'paused'
  if(status==='working')return workActivity(node,now)
  if(status==='ready'&&node.decision==='rejected')return 'rejected'
  if(node.id==='ideation'&&status==='ready'&&!node.summary&&!node.outputs.master){
    if(state.instructionsCopied)return state.started?'waiting':'copied'
    if(state.started)return 'handoff'
  }
  return status
}

export const phases={
  locked:{label:'Locked',color:'#645b54'},
  ready:{label:'Ready',color:'#86bebf'},
  handoff:{label:'Copy instructions',color:'#94bbff'},
  copied:{label:'Instructions copied',color:'#ff9f47'},
  waiting:{label:'Waiting for agent',color:'#ff9f47'},
  queued:{label:'Waiting',color:'#ffb869'},
  inactive:{label:'No recent update',color:'#aca8a4'},
  working:{label:'In progress',color:'#59a9ff'},
  review:{label:'Needs review',color:'#ffd363'},
  paused:{label:'Paused',color:'#c6a4ff'},
  rejected:{label:'Rejected',color:'#ff7870'},
  error:{label:'Needs attention',color:'#ff8077'},
  acceptedDraft:{label:'Draft accepted',color:'#ffb869'},
  approved:{label:'Approved',color:'#76d7a0'},
  done:{label:'Complete',color:'#76d7a0'}
}

export function workflowLabel(state,phase){
  const nodes=Object.values(state.nodes)
  const current=n=>phase?.[n.id]??nodePhase(state,n)
  const count=status=>nodes.filter(n=>current(n)===status).length
  if(state.paused)return 'Paused'
  if(state.nodes.result.status==='approved')return count('acceptedDraft')?'Approved · Includes clothing draft':'Approved'
  if(!state.started)return state.instructionsCopied?'Instructions copied · Add references':'Add references to start'
  const rejected=nodes.filter(n=>current(n)==='rejected')
  if(rejected.length)return rejected.length===1?rejected[0].title+' rejected':rejected.length+' rejected'
  if(count('error'))return count('error')===1?'1 needs attention':count('error')+' need attention'
  if(count('review'))return count('review')+' awaiting review'
  const activity=[['working','in progress'],['queued','waiting'],['inactive','without recent updates']]
    .map(([key,label])=>count(key)?count(key)+' '+label:null).filter(Boolean)
  if(activity.length)return activity.join(' · ')
  const first=current(state.nodes.ideation)
  if(first==='handoff')return 'References saved · Copy LLM instructions'
  if(first==='waiting')return 'Instructions copied · Waiting for agent'
  if(count('paused'))return 'Steps paused'
  return 'Waiting for agent'
}
