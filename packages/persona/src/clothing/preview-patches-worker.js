import {buildPatches} from './preview-patches.js'

self.onmessage=async({data})=>{
  try{
    const patches=await buildPatches(data)
    self.postMessage({patches},patches.flatMap(p=>p.levels.map(l=>l.list.buffer)))
  }catch(error){self.postMessage({error:String(error)})}
}
