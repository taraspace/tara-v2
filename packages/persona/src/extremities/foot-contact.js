// A short-range, displacement-driven plantar contact model. Positions are
// welded, in world metres. Floor height is independent of the camera. There
// is no implicit re-registration or inferred weight on a lifted foot.
import {smooth,clamp} from '../math/mesh.js'
import {toes} from './controls.js'
import {createPlantarField,padStrength} from '../dynamics/plantar.js'

// The binding is entirely in the immutable anchor mesh. Share the expensive
// nearest-neighbour pass, never a contact solver or its pressure buffers.
const bindings=new WeakMap()
export function plantarBinding(data,side){
  const {anchor,jointIds,jointNames,offsets}=data
  let cached=bindings.get(jointIds)
  if(!cached||cached.anchor!==anchor||cached.jointNames!==jointNames||cached.offsets!==offsets){
    cached={anchor,jointNames,offsets}
    bindings.set(jointIds,cached)
  }
  if(cached[side])return {...cached[side]}
  const sign=side==='right'?-1:1,groups=Array.from({length:8},()=>[])
  for(let i=0,k=0;k<anchor.length;i++,k+=3){
    if(anchor[k]*sign<=0||anchor[k+1]>.117)continue
    const d=toes.indexOf(jointNames[jointIds[offsets[i]]].split('_')[0])
    const g=d<0?(anchor[k+2]<.019?5:anchor[k+2]<.074?6:7):d
    groups[g].push(k)
  }
  // Protect the interdigital seams. On a tightly fitted foot there may
  // be less than a tenth of a millimetre of clearance at the inner edge.
  const freedom=new Float32Array(anchor.length/3)
  for(let d=0;d<5;d++)for(const k of groups[d]){
    let nearest=.006**2
    for(const j of [d-1,d+1]){
      if(j<0||j>=5)continue
      for(const m of groups[j]){
        const x=anchor[k]-anchor[m],y=anchor[k+1]-anchor[m+1],z=anchor[k+2]-anchor[m+2]
        nearest=Math.min(nearest,x*x+y*y+z*z)
      }
    }
    freedom[k/3]=smooth(.003,.006,Math.sqrt(nearest))
  }
  cached[side]={side,groups,freedom}
  return {...cached[side]}
}

export function createFootContact(data){
  const pressure=new Float32Array(data.anchor.length/3)
  const feet=['left','right'].map(side=>plantarBinding(data,side))
  function apply(positions,{floor=0,load=1,left=load,right=load,digits,previousLoad,compression,manual}={}){
    const p=positions
    pressure.fill(0)
    for(const foot of feet){
      const {side,groups,freedom}=foot
      const share=clamp(side==='left'?left:right,0,1)
      if(!share)continue
      const settings=digits?.[side]
      const response=padStrength(settings)
      if(response){
        foot.field??=createPlantarField(data.anchor,groups,freedom)
        foot.field(p,pressure,settings,{floor,share,previous:previousLoad?.[side],heel:compression?.[side]})
      }
      // In a manual pose only the enhanced field assumes equal support.
      // A stored pad loading gesture still blends against its original.
      const classic=manual?(manual[side]?.padCompression??manual.padCompression??0)*.01:share
      const amount=clamp(classic,0,1)*(1-response)
      if(!amount)continue
      for(const [id,group] of groups.entries()){
        const pad=id===5?.019:id>=6?.013:id===0?.010:.0075
        let sx=0,sz=0,n=0
        for(const k of group){
          const w=smooth(pad,0,p[k+1]-floor)
          sx+=w*p[k];sz+=w*p[k+2];n+=w
        }
        if(n<1e-6)continue
        sx/=n;sz/=n
        for(const k of group){
          const y=p[k+1]-floor
          if(y>=pad*1.3)continue
          const weight=amount*smooth(pad,0,y)
          pressure[k/3]+=weight
          // Compress the soft bottom band and distribute the lost height
          // laterally around the local centre of the loaded patch.
          const expansion=amount*smooth(0,pad*.42,y)*smooth(pad*1.3,pad*.45,y)
          const dx=p[k]-sx,dz=p[k+2]-sz
          const bulge=expansion*(id<5?freedom[k/3]:1)*Math.min(.069,pad*.052/Math.max(.001,Math.hypot(dx,dz)))
          p[k]+=dx*bulge;p[k+2]+=dz*bulge
          p[k+1]=floor+Math.max(0,y)*(1-.55*weight)
        }
      }
    }
    return p
  }
  function rest(positions,pads){
    return feet.filter(foot=>pads[foot.side].padResponse).map(foot=>{
      const indices=foot.indices??=Uint32Array.from(foot.groups.flat())
      const samples=new Float32Array(indices.length*3)
      let n=0
      for(const k of indices){
        samples[n++]=positions[k];samples[n++]=positions[k+1];samples[n++]=positions[k+2]
      }
      return {indices,samples}
    })
  }
  return {apply,pressure,rest}
}
