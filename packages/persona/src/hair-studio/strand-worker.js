import {simulate,dt,shakeForce} from './dynamics.js'
import {fromScalp,earColliders} from './scalp-field.js'
import {fromContact} from './contact.js'

// One interactive shake. Keep the simulation state here and return only
// the latest requested pose, using the same fixed steps as a local solve.
let solver,contact,kick,time=0
const settings={}
self.onmessage=({data})=>{
  if(data.styled){
    kick=data.kick
    contact=fromContact(data.contact)
    solver=simulate(data.styled,settings,earColliders,fromScalp(data.scalp),contact)
    return
  }
  if(data.contact){
    contact.data.set(data.contact)
    return
  }
  Object.assign(settings,data.settings)
  while(time<data.until){
    solver.step(time,shakeForce(time),time<.09?kick:undefined)
    time+=dt
  }
  const pose=data.pose??new Float32Array(solver.delta.length)
  pose.set(solver.delta)
  self.postMessage(pose,[pose.buffer])
}
