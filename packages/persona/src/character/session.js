import {isolatedModel} from './isolated.js'
import {componentRoute} from './components.js'

const networks=['body','face','skinning','pose','detail']
let pending
export function session(get){
  if(!pending)pending=Promise.all(['model.json','calibration.bin','layout.bin','lining.bin',...networks.map(n=>n+'.student')].map(n=>get(n)))
    .then(([json,calibration,layout,lining,...layers])=>{
      const spec=JSON.parse(new TextDecoder().decode(json))
      const model=isolatedModel(spec,calibration,Object.fromEntries(networks.map((n,i)=>[n,layers[i]])))
      Object.assign(model.body,{layoutBytes:layout,nativeOnly:true,liningFaces:new Uint32Array(lining.buffer)})
      const {mean,mask,patches}=model.head
      model.fitting={mean,mask,patches:patches.map(p=>({...p,origin:p.origin.slice()}))}
      model.face=model.head
      return model
    }).catch(error=>{pending=undefined;throw error})
  return pending
}
export function workerNetwork(){
  function read(name){
    const r=new XMLHttpRequest()
    r.open('GET',(import.meta.env?.MODE==='web'?'/character/':componentRoute)+name,false)
    r.responseType='arraybuffer'
    r.send()
    if(r.status!==200)throw Error('Missing local motion layer')
    return new Uint8Array(r.response)
  }
  const spec=JSON.parse(new TextDecoder().decode(read('model.json')))
  return {spec,calibration:read('calibration.bin'),bytes:read('pose.student')}
}
