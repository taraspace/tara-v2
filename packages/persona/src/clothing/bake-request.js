import {localFetch} from '../platform/companion.js'
import {garmentURL,rememberOptimizer} from './cloth-host.js'
import {usesPulloverGrid} from './definitions.js'
import {cachedSolve} from './solve-cache.js'

// Both NeDO services emit progress lines followed by one result. Keep
// ordinary JSON support for clients and services without progress.
export async function requestBake(url,input,signal,progress,rebuild=false,decode,interactive=true){
  const packet=JSON.stringify(input)
  const pullover=url!==garmentURL&&usesPulloverGrid(input.type)
  return cachedSolve(url,packet,signal,rebuild,()=>send(url,packet,signal,progress,rebuild,interactive),msg=>{
    const result=decode?decode(msg):msg
    if(pullover)rememberOptimizer(msg.stats?.optimizer)
    return result
  },pullover)
}

async function send(url,body,signal,progress,rebuild,interactive){
  const headers={'Content-Type':'application/json'}
  if(rebuild)headers['Cache-Control']='no-cache'
  if(progress)headers.Accept='application/x-ndjson'
  const key=url===garmentURL?'garment':'cloth'
  const res=await localFetch(key,url,{method:'POST',headers,body,signal},{interactive})
  const type=res.headers.get('content-type')||''
  if(type.includes('application/json')){
    const result=await res.json()
    if(!res.ok||result.error)throw Error(result.error||'The local cloth bake failed.')
    return result
  }
  if(!res.ok||!type.includes('ndjson'))throw Error('The local cloth service did not return a valid bake.')
  const reader=res.body.pipeThrough(new TextDecoderStream()).getReader()
  let pending=''
  while(true){
    const {value,done}=await reader.read()
    if(done)throw Error('NeDO stopped before completing the bake.')
    // The final line may contain a full animation. Scan each chunk once.
    if(!value.includes('\n')){pending+=value;continue}
    const lines=value.split('\n')
    lines[0]=pending+lines[0]
    pending=lines.pop()
    for(const line of lines){
      if(!line)continue
      const msg=JSON.parse(line)
      if(msg.error)throw Error(msg.error)
      if(msg.progress==null)return msg
      progress?.(msg.progress)
    }
  }
}
