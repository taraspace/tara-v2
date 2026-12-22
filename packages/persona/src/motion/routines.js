import {Quaternion} from 'three'
import {loadClip} from './clip.js'
import {eyeMotion,eyeChannels} from '../portrait/eye-motion.js'

// The animation library keeps the full Idle loop. Body has a shorter
// turn-around, with enough time to settle on both legs before returning.
export const routineLength=5
export const routines={
  standard:{label:'Standard',travel:1,cues:[[.85,'smile',.65]]},
  quiet:{label:'Quiet idle',travel:.72,cues:[]},
  expressive:{label:'Expressive',travel:1,cues:[[0,'surprise',.72],[1.9,'smile',1]]}
}
function ease(t){
  t=Math.max(0,Math.min(1,t))
  return t*t*(3-2*t)
}
function mix(a,b,t){
  for(let j=0;j<a.length;j++)a[j]+=t*(b[j]-a[j])
}

// Pre-sample the same idle glances, blinks and pupil response used by
// Animate eyes. Workers starting anywhere in the loop get identical cues.
function eyeTrack(fps){
  const step=eyeMotion(1)
  return Array.from({length:routineLength*fps},(_,i)=>{
    const sample={...step(i?1/fps:0)}
    const gain=ease(Math.min(i/fps,routineLength-i/fps)/.4)
    for(const k in sample)sample[k]*=gain
    return sample
  })
}

export async function loadRoutine(id,get=loadClip,names){
  const {travel,cues}=routines[id]
  const idle=await get('Idle')
  // Procedural accents act only on expression controls, leaving Idle's other channels alone.
  const accents={
    smile:{mouthCornerPullL:.62,mouthCornerPullR:.62,eyeCheekRaiseL:.32,eyeCheekRaiseR:.32},
    surprise:{browRaiseInL:.5,browRaiseInR:.5,browRaiseOuterL:.45,browRaiseOuterR:.45,eyeWidenL:.34,eyeWidenR:.34,jawOpen:.18}
  }
  const channels=cues.map(([,kind])=>Object.entries(accents[kind])
    .map(([key,value])=>[names?.indexOf(key)??-1,value]).filter(([i])=>i>=0))
  const eyes=names&&eyeTrack(idle.fps)
  function sampler({rig}){
    // Routine eye cues replace the full-length glance timeline.
    const options={rig,animateEyes:false}
    const body=idle.sampler(options),opening=idle.sampler(options)
    return time=>{
      const t=(time%routineLength+routineLength)%routineLength
      // Crossfade two moving portions of Idle over the final 800 ms.
      // Both position and velocity then match across the wrap.
      const pose=body(t+.8)
      if(t>4.2){
        const start=opening(t-4.2),w=ease((t-4.2)/.8)
        for(const key of ['translations','scales','raw'])mix(pose[key],start[key],w)
        const q=pose.rotations
        for(let i=0;i<q.length;i+=4)Quaternion.slerpFlat(q,i,q,i,start.rotations,i,w)
      }
      pose.stance=travel*(.8-1.72*ease((t-.35)/1.85)+1.72*ease((t-2.9)/1.85))
      for(const [i,[start,,strength]] of cues.entries()){
        const end=cues[i+1]?.[0]??routineLength
        if(t<=start||t>=end)continue
        const w=strength*ease(Math.min(t-start,end-t)/.82)
        for(const [index,value] of channels[i])pose.raw[index]+=(value-pose.raw[index])*w
      }
      if(eyes){
        const eye=eyes[Math.round(t*idle.fps)%eyes.length]
        pose.raw.set(eyeChannels(names,pose.raw)(eye))
        pose.pupil=eye.pupil
      }
      return pose
    }
  }
  return {...idle,id,length:routineLength,frames:routineLength*idle.fps+1,planted:true,sampler}
}
