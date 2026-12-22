// The ordinary poser and captured clips share the same flexor, extensor
// and pad response. Loads are relative, distances metres, angles radians
// internally. Constants are animation parameters, not measured tissue.
import {toes} from '../extremities/controls.js'
import {clamp,smooth} from '../math/mesh.js'

const sides=['left','right']
const rad=Math.PI/180,inertia=1.55e-5,step=1/240
const bends=toes.map(name=>[name+'Mtp',name+'Ip',name+'Dip'])
export const bendKeys=['toeCurl','toeLift',...bends.flat()]
export const springKeys=['toeSpring','restCurl','springStiffness','springDamping','tipSoftness','soleFriction',
  ...toes.map(id=>id+'RestCurl')]

const get=(digits,side,key)=>digits?.[side]?.[key]??digits?.[key]
export const hasSpring=(digits,side)=>get(digits,side,'toeSpring')>0

// An explicit zero joint angle is a lock. Zero gesture amounts are neutral.
export function toeBendLocks(digits,side){
  const value=key=>get(digits,side,key)
  const all=!!(value('toeCurl')||value('toeLift'))
  return bends.map(keys=>all||keys.some(key=>Number.isFinite(value(key))))
}

export function springProfile(digits,side,preset){
  if(!hasSpring(digits,side))return
  const value=(key,initial=100,max=200)=>clamp(get(digits,side,key)??initial,0,max)*.01
  const strength=value('toeSpring',0,100)
  const rest=value('restCurl',40,100)*40
  const stiffness=value('springStiffness')
  const k=.014+.174*(stiffness<=1?.15*stiffness:.15+.85*(stiffness-1))**1.55
  const lock=toeBendLocks(digits,side)
  return {
    strength,k,
    damping:2*Math.sqrt(inertia*k)*(.55+1.38*.6*value('springDamping')),
    friction:.32*value('soleFriction'),
    yieldM:.00165*(1+.13*(preset?.adipose??0)+.22*(value('tipSoftness')-1)),
    // The hallux has a single IP hinge. Give it a short excursion.
    rest:toes.map((id,i)=>lock[i]?0:rad*Math.min(35,rest*value(id+'RestCurl'))*(i?1:.2))
  }
}

function torque(p,rest,a,v,load,gap,arm,depth,speed,extension){
  const sn=Math.sin(a),cs=Math.cos(a)
  const lever=Math.max(0,arm*cs-depth*sn)
  const approach=Math.max(0,arm*sn-depth*(1-cs)-Math.max(0,gap-.0004))
  const normal=5.7*load*approach/(p.yieldM+approach)
  const slip=speed-v*(depth*cs+arm*sn)
  const friction=p.friction*normal*Math.tanh(slip/.018)
  const tendon=.32*p.k*(Math.max(0,rest-a)-Math.max(0,a-rest+.12*rad*Math.max(0,extension)))
  return p.k*(rest-a)+tendon-normal*lever+friction*depth
}

function travel(p,d,a){
  const degrees=a/rad
  const limited=d===4&&degrees>13?13+10*Math.tanh((degrees-13)/10):degrees
  return limited*p.strength
}

// For an isolated static pose solve for zero net moment. Untracked swing
// uses a release envelope parameterized by distance from the support plane.
// This keeps a seek independent of which frames happened to be rendered.
export function supportedCurl(p,d,load,gap,arm,depth,extension,moving=false){
  const rest=p.rest[d]
  if(!rest)return 0
  let lo=0,hi=rest
  for(let n=0;n<14;n++){
    const a=(lo+hi)*.5
    if(torque(p,rest,a,0,load,gap,arm,depth,0,extension)>0)lo=a
    else hi=a
  }
  const release=moving?smooth(0,.003+p.damping/p.k*.12,gap):1
  return travel(p,d,hi*(.65+.35*release))
}

// One six-channel sample per interval, with no duplicate closing key.
// The motion loader verifies the take digest and matching interval count.
const fps=24,substeps=10,stride=6
export function loadToeSupport(meta,buffer){
  const invalid=()=>{throw Error('Invalid Footsie toe support data')}
  const frames=meta?.count
  if(meta?.version!==1||meta.fps!==fps||!Number.isSafeInteger(frames)||frames<1||meta.stride!==stride||
    !(buffer instanceof ArrayBuffer)||buffer.byteLength!==meta.length)invalid()
  const data={count:frames}
  for(const side of sides){
    const entry=meta[side]
    if(!Array.isArray(entry)||entry[0]!=='f4'||entry[2]!==frames*4*stride||
      !Number.isSafeInteger(entry[1])||entry[1]<0||entry[1]%4||entry[1]+4*entry[2]>meta.length)invalid()
    const track=data[side]=new Float32Array(buffer,entry[1],entry[2])
    if(!track.every(Number.isFinite))invalid()
  }
  const adipose=meta.preset?.adipose
  data.preset={adipose:Number.isFinite(adipose)?clamp(adipose,-1,1):0}
  return data
}

function periodic(p,d,track,offset,frames){
  const count=frames*substeps
  const out=new Float32Array(count)
  const rest=p.rest[d]
  let a=rest,v=0
  // Warm up for one period. Integrate at 240 Hz with implicit viscous
  // damping. Both random seeks and worker slices read the same trajectory.
  for(let i=-count;i<count;i++){
    const j=(i+count)%count,f=Math.floor(j/substeps),t=(j%substeps)/substeps
    const l=offset+f*stride,h=offset+(f+1)%frames*stride
    const at=k=>track[l+k]+t*(track[h+k]-track[l+k])
    if(i>=0)out[i]=a
    const moment=torque(p,rest,a,v,at(0),at(1),at(2),at(3),at(4),at(5))
    v=(inertia*v+step*moment)/(inertia+step*p.damping)
    a+=v*step
    if(a<0||a>35*rad){a=clamp(a,0,35*rad);v=0}
  }
  return out
}

// Cache by the private contact table, so edits to one ray reuse the rest.
// Weak ownership lets switching takes release all the associated curves.
const caches=new WeakMap()
function curve(p,d,track,offset,frames){
  if(!caches.has(track))caches.set(track,new Map())
  const cache=caches.get(track)
  const key=[offset,p.rest[d],p.k,p.damping,p.friction,p.yieldM].join('/')
  if(!cache.has(key)){
    if(cache.size>=24)cache.delete(cache.keys().next().value)
    cache.set(key,periodic(p,d,track,offset,frames))
  }
  return cache.get(key)
}

export function footsieSprings(sample,digits,support){
  const frames=support?.count??120,count=frames*substeps
  const active={}
  for(const side of sides){
    const p=springProfile(digits,side,support?.preset)
    if(!p)continue
    // The measured pad tracks cover the four lesser toes. Estimate hallux
    // support from the capture's aggregate foot contact and IP lever.
    active[side]=toes.map((id,d)=>{
      if(!p.rest[d])return
      let track=support?.[side],offset=(d-1)*frames*stride
      if(!d||!track){
        track=new Float32Array(frames*stride)
        offset=0
        for(let i=0;i<frames;i++){
          const q=sample(i/fps).feet[side]
          track.set([q[88],q[89],.021,.009,0,q[64+d]],i*stride)
        }
      }
      return {id,d,track,offset,p,angles:curve(p,d,track,offset,frames)}
    })
  }
  return (time,side)=>{
    const result={}
    const u=((time*240)%count+count)%count,i=Math.floor(u)
    for(const ray of active[side]??[]){
      if(!ray)continue
      const {id,d,p,angles,track,offset}=ray
      const ip=travel(p,d,angles[i]+(u-i)*(angles[(i+1)%count]-angles[i]))
      const frame=Math.floor(u/substeps),fraction=u/substeps-frame
      const low=track[offset+frame*stride+1],next=track[offset+((frame+1)%frames)*stride+1]
      const gap=low+fraction*(next-low),contact=smooth(.003,.001,gap)
      // Counter-rotate at the MTP as the pad seats. The standing solver
      // rechecks the actual fitted surface against the common plane.
      result[id+'Ip']=ip
      result[id+'Mtp']=ip*(d?.42:.48)*contact
      if(d)result[id+'Dip']=ip*(.06-.34*contact)
    }
    return result
  }
}
