import {fromScalp,earColliders} from './scalp-field.js'
import {fromContact} from './contact.js'
import {simulate,shakeForce,dt} from './dynamics.js'
import {angularVisibility,viewAxes} from './strand-visibility.js'
import {projectStrands,reduceStrands,portraitSpans,includeView,movingSpans} from './strand-reduction.js'
import {spanBudget} from './strand-budget.js'

let input,poses,view,orbitWeights

function orbit(scale,budget=spanBudget(scale,true)){
  // Keep one weight per sample. The other seven channels can be recovered
  // from the guide textures when a zoom actually crosses the tolerance.
  const samples=projectStrands(input,viewAxes([0,0,1]))
  orbitWeights??=angularVisibility(samples,input.grid,input.skin)
  input.grid=null
  return reduceStrands(samples,orbitWeights,budget,{spatial:true,threshold:.06,bias:.8})
}

// Body vertices are in actor space. Transform the private worker copy once
// using the rest fit, never the current playhead's head or garment motion.
function prepare(source,scale){
  input=source
  const {positions:p,inverse:e}=input.body
  for(let i=0;i<p.length;i+=3){
    const x=p[i],y=p[i+1],z=p[i+2]
    for(let j=0;j<3;j++)p[i+j]=x*e[j]+y*e[4+j]+z*e[8+j]+e[12+j]
  }
  input.skin=fromScalp(input.scalp)
  input.surface=fromContact(input.contact)
  return orbit(scale)
}

// Predict two exposed poses once per fitted groom. This private simulation
// never changes a live guide, a motion cache or the user's playback state.
function swing(){
  const solver=simulate(input.styled,input.physics,earColliders,input.skin,input.surface)
  const list=[]
  let time=0
  for(const end of [.70,.95]){
    while(time<end-dt/2){
      solver.step(time,shakeForce(time))
      time+=dt
    }
    list.push(solver.delta.slice())
  }
  return list
}

function send(kind,plan,scale){
  self.postMessage({kind,plan,scale},plan?[plan.words.buffer,plan.centers.buffer,plan.ranges.buffer]:[])
}

// Yield to the owner between visibility passes. A newer camera can replace
// the pending job without queuing a full bake for every pointer event.
self.onmessage=({data})=>{
  if(data.source){
    send('orbit',prepare(data.source,data.scale),data.scale)
    return
  }
  if(data.turnBudget){
    send('turn',orbit(data.scale,data.turnBudget))
    return
  }
  if(data.zoom){
    view=null
    send('zoom',orbit(data.scale),data.scale)
    return
  }
  if(data.direction){
    view=portraitSpans(input,data.direction,data.scale)
    send('portrait',view.portrait)
    return
  }
  const {axes}=view.samples
  if(data.pass<2){
    poses??=swing()
    includeView(input,view.weights,axes,poses[data.pass],view.scale)
  }else{
    // A little extra coverage either side of this camera lets a moving
    // head turn before the general orbit list is needed.
    const angle=(data.pass===2?-1:1)*Math.PI/20
    const direction=[0,1,2].map(j=>Math.cos(angle)*axes[6+j]+Math.sin(angle)*axes[j])
    includeView(input,view.weights,viewAxes(direction),null,view.scale)
  }
  if(data.pass===3){
    send('moving',movingSpans(view))
    view=null
  }else send('continue',null)
}
