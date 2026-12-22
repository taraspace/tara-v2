import {createLockSolver,lockDt} from './motion.js'
import {packFan} from './friction.js'
import {shakeForce} from '../dynamics.js'
import {fromContact} from '../contact.js'
import {fromScalp} from '../scalp-field.js'

// The sample uses the very same impulse, scalp and dressed field as Shake.
// Bake in portrait space. Applying the head transform again would double it.
export function gameShake(rig,settings,{colliders,scalp,contact},onProgress=()=>{}){
  const fps=30,steps=Math.round(1/(fps*lockDt)),motion=[],fan=[]
  const solver=createLockSolver(rig,settings,{colliders,scalp:fromScalp(scalp),contact:fromContact(contact)})
  for(let frame=0;frame<90;frame++){
    for(let i=0;i<steps;i++){
      const time=(frame*steps+i)*lockDt
      solver.step(time,shakeForce(time))
    }
    motion.push(solver.delta.slice())
    fan.push(packFan(solver.fan))
    if(frame%9===8)onProgress((frame+1)/90)
  }
  // Shake uses one static dressed field and has no moving support track.
  return {motion,fan,fps,clipName:'Shake',sample:true,loop:false}
}
