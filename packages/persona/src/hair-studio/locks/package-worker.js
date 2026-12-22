import {gamePackage} from './game.js'
import {gameShake} from './game-clip.js'

async function pack({bake,fibers,look,name,clip,fields,target}){
  const progress=message=>self.postMessage({message})
  const options=clip??gameShake(bake.rig,look.groom,fields,value=>progress('Simulating shake · '+Math.round(value*100)+'%'))
  progress('Building game meshes and textures')
  if(target==='console'){
    options.player=(await import('./portrait-player.js?raw')).default
    options.playerLicense=(await import('../../../LICENSE?raw')).default
  }
  const bytes=await gamePackage(bake,fibers,look,name,{...options,target,progress,scalp:fields?.scalp})
  self.postMessage({bytes,clipName:options.clipName},[bytes.buffer])
}
self.onmessage=({data})=>pack(data).catch(e=>self.postMessage({error:e.message||'Could not package game hair'}))
