import {Quaternion} from 'three'

const sides=['left','right']
const stride=100,fps=24,opening=5,maxClearance=Math.fround(.016)
// The standing study supplies the duration when selected.
export const footsie={label:'Footsie · Standing',frames:0,fps,length:0,body:true,footsie:true,planted:true}

function check(ok){
  if(!ok)throw Error('Invalid Footsie barefoot loop. Reopen the standing study to retry.')
}

// The original barefoot edit and its extension share a 5 s opening.
// Each has one duplicate closing key and a support table without that key.
export function footsieTrack(meta,bytes,idle,fit,support){
  const frames=meta?.frameCount
  check(meta?.version===1&&meta.id==='take01'&&meta.stride===stride&&meta.fps===fps&&
    meta.loopStart===192&&meta.returnStart===288&&Number.isSafeInteger(frames)&&frames>opening*fps&&
    (!support||support.count===frames-1)&&
    meta.length===bytes.byteLength&&fit&&fit.sha256===meta.fit)
  const length=(frames-1)/fps
  const track={}
  for(const side of sides){
    const [type,start,n]=meta[side]??[]
    check(type==='f4'&&n===frames*stride&&Number.isInteger(start)&&start>=0&&start%4===0&&start+n*4<=bytes.byteLength)
    const data=new Float32Array(bytes,start,n),joints=fit[side]?.joints
    check(data.every(Number.isFinite)&&(fit[side]?.arm?.length===3||joints?.length>=9))
    const arm=fit[side].arm??[0,1,2].map(i=>joints[6+i]-joints[3+i])
    check(Math.hypot(...arm)>.04&&Math.hypot(...arm)<.3)
    for(let j=0;j<stride;j++)check(data[j]===data[n-stride+j])
    for(let i=0;i<n;i+=stride){
      check(data[i+88]>=0&&data[i+88]<=1&&data[i+89]>=0&&data[i+89]<=maxClearance&&data[i+91]===0)
      for(let k=i+3;k<i+55;k+=4)check(Math.abs(Math.hypot(...data.subarray(k,k+4))-1)<.0001)
    }
    track[side]={data,arm}
  }
  // Centre on the double-support ankle midpoint. Keep the real asymmetry,
  // including fore/aft stagger. Only the opening determines the origin.
  let best=Infinity,centre
  const a=track.left.data,b=track.right.data
  for(let i=0;i<=opening*fps*stride;i+=stride){
    const pitch=Math.abs(a[i+59])+Math.abs(b[i+59])
    if(pitch<best){
      best=pitch
      centre=[(a[i]+b[i])/2,0,(a[i+2]+b[i+2])/2]
    }
  }
  // Keep the first take's upper body intact. Fit whole quiet-idle cycles
  // into the continuation with unit speed at both joins.
  const extra=length-opening
  const idlePeriod=idle.length??opening
  const adjustment=Math.round(extra/idlePeriod)*idlePeriod-extra
  return {...footsie,frames,length,support,sampler(options){
    const sample=idle.sampler(options)
    const feet={left:new Float32Array(stride),right:new Float32Array(stride)}
    return seconds=>{
      if(!Number.isFinite(seconds))throw Error('Invalid animation time')
      const time=Math.min(length,Math.max(0,seconds))
      const frame=time*fps,j=Math.floor(frame),f=frame-j
      const i=j*stride,k=Math.min(j+1,frames-1)*stride
      const phase=time===length?0:time
      const prev=(phase+length-.075)%length*fps,h=Math.floor(prev)*stride
      const previousLoad={}
      for(const side of sides){
        const {data,arm}=track[side],q=feet[side]
        for(let n=0;n<3;n++)q[n]=data[i+n]+f*(data[k+n]-data[i+n])-centre[n]
        for(let n=3;n<55;n+=4)Quaternion.slerpFlat(q,n,data,i+n,data,k+n,f)
        for(let n=55;n<91;n++)q[n]=data[i+n]+f*(data[k+n]-data[i+n])
        // Reuse the discarded prop slots for the unposed ankle-to-ball
        // lever. This lets each worker replant a differently sized foot.
        q.set(arm,93)
        previousLoad[side]=data[h+88]+(prev-Math.floor(prev))*(data[h+stride+88]-data[h+88])
      }
      const u=phase>opening?(phase-opening)/extra:0
      const upper=sample(phase+adjustment*u*u*(3-2*u))
      return {raw:upper.raw,rotations:upper.rotations,translations:upper.translations,feet,previousLoad,time,support}
    }
  }}
}
