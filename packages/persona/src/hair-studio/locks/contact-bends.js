import {N,stride} from '../curves.js'
import {blocksPerFiber,blockSize} from './view-bins.js'
import {projectSupport,projectSpan,spanProjection} from './support.js'

const profile={length:.020,margin:.8,limit:.014,slope:.55}

// Long chords can bridge a shoulder even when both ends clear the cloth.
// Shorter ones only need extra rows near the fitted surface. Evaluate in
// rest space so the topology never changes with garment motion.
export function sectionRisks(out,contact){
  const count=out.length/stride
  const risk=new Uint8Array(count*blocksPerFiber)
  for(let i=0;i<count;i++){
    for(let j=1,k=i*stride+3;j<N;j++,k+=3){
      const b=i*blocksPerFiber+Math.floor((j-1)/blockSize)
      if(risk[b]||Math.min(out[k-2],out[k+1])>1.49)continue
      const x=out[k]-out[k-3],y=out[k+1]-out[k-2],z=out[k+2]-out[k-1]
      const d=x*x+y*y+z*z
      if(d<.012*.012)continue
      // The front curtain drapes across shoulder and collar folds. Behind
      // the head, reserve extra vertices for long spans near the back.
      const front=Math.max(out[k-1],out[k+2])>0,long=d>=.024*.024
      if(!front&&!long)continue
      const limit=front?.012:.024
      if(front&&long||!contact?.gap||contact.gap(out[k-3],out[k-2],out[k-1])<=limit||
         contact.gap(out[k],out[k+1],out[k+2])<=limit)risk[b]=1
    }
  }
  return risk
}

// Rarely, the last point chooses the far side of a thin shoulder while its
// neighbor stays on the near side. Reproject a rest-length continuation
// from the neighbor only as the terminal chord becomes implausibly long.
const guardLength=.065,guardBlend=.017
export const bendGLSL=spanProjection(profile)+`
vec3 guardTip(vec3 p,vec3 prev,float restLength){
  float d=length(p-prev);
  float excess=d-max(${guardLength},4.*restLength);
  if(excess<=0.)return p;
  vec3 goal=drapeMoving(mix(prev,p,restLength/d));
  return mix(p,goal,smoothstep(0.,${guardBlend},excess));
}
`

// CPU mirrors for the independent dressed-mesh intersection probe.
export function projectBend(out,start,end,a,b=a,mix=0){
  return projectSpan(out,start,end,a,b,mix,profile)
}

export function guardTip(out,prev,restLength,a,b=a,mix=0){
  const d=Math.hypot(out[0]-prev[0],out[1]-prev[1],out[2]-prev[2])
  const excess=d-Math.max(guardLength,4*restLength)
  if(excess<=0)return false
  const goal=new Float32Array(3)
  for(let j=0;j<3;j++)goal[j]=prev[j]+(out[j]-prev[j])*(restLength/d)
  projectSupport(goal,0,a,b,mix)
  const t=Math.min(1,excess/guardBlend),w=t*t*(3-2*t)
  for(let j=0;j<3;j++)out[j]+=(goal[j]-out[j])*w
  return true
}
