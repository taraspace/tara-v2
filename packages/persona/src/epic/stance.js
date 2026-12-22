import {translatePose} from '../posing/translate.js'

// Short changes in angular alignment are enough to bring the knees together.
// Fit the adduction to the available inner-thigh space on each identity.
export const referenceAngles=Object.fromEntries(['_l','_r'].flatMap(s=>[
  ['upperarm'+s,[0,-4,0]],['thigh'+s,[0,7.22,0]],['calf'+s,[0,-10,0]],['foot'+s,[-10,0,0]]
]))

export function stanceSolver(data,pose) {
  const ids=[]
  const pelvis=3*data.jointNames.indexOf('thigh_l')
  for(let i=0;i<data.anchor.length;i+=3){
    const h=data.anchor[i+1]
    if(h>.23&&h<.754&&Math.abs(data.anchor[i])<.135)ids.push(i)
  }
  const narrow=Int32Array.from(ids)
  const cache=new WeakMap()
  return (rest,id,options)=>{
    const out=apply(rest,id,options)
    if(options.translations&&Object.keys(options.translations).length)translatePose(data,out,options.translations)
    return out
  }
  function apply(rest,id,options){
    const study=id==='study',amount=options.amount??1
    const room=Math.min(5,Math.max(0,(rest.values[7]-103)*.46))
    if(!study&&(!room||!['relaxed','stride','contrapposto'].includes(id)))return pose(rest,id,options)
    const custom=options.angles||{}
    const angles={}
    if(study)for(const key in referenceAngles)angles[key]=referenceAngles[key].map(x=>x*amount)
    for(const side of ['_l','_r']){
      if(!study)angles['upperarm'+side]=[0,0,0]
      angles['upperarm'+side][1]-=room*amount*(study?.8:1.55)
    }
    // Adult studio stance with unlocked knees and a small natural elbow bend.
    if(study&&options.detail?.forearmProfile){
      for(const s of ['_l','_r']){
        angles['thigh'+s][2]=2.2*amount
        angles['calf'+s][2]=-4.4*amount
        angles['foot'+s][2]=2.2*amount
        angles['upperarm'+s][0]=-5*amount
        angles['upperarm'+s][1]-=.4*amount
        angles['upperarm'+s][2]=-1.7*amount
        angles['lowerarm'+s]=[0,0,-4*amount]
      }
    }
    const manualLeg=study&&Object.keys(custom).some(k=>/^(thigh|calf|foot|pelvis)/.test(k))
    function applyAngle(delta,withEdits=true){
      if(study)for(const s of ['_l','_r']){
        angles['thigh'+s][1]=7.22*amount-delta
        angles['calf'+s][1]=-10*amount+1.58*delta
        angles['foot'+s][1]=-.58*delta
      }
      const combined={...angles}
      for(const [key,value] of Object.entries(withEdits?custom:{})){
        const from=angles[key]||[0,0,0]
        combined[key]=value.map((v,i)=>v+from[i])
      }
      return pose(rest,study?'relaxed':id,{...options,manualAngles:withEdits?custom:{},angles:combined})
    }
    if(!study)return applyAngle(0)
    if(options.clearance===false)return applyAngle(0)
    const repeatable=amount===1&&(!Object.keys(custom).length||manualLeg)
    const mode=[options.surfaceRelief??!options.reference,options.correctives!==false,!!options.detail?.forearmProfile].join()
    const memo=cache.get(rest)
    const known=repeatable&&memo?.mode===mode?memo.delta:undefined
    if(known!==undefined)return applyAngle(known)
    // Keep the fitted stance as the base when posing either leg.
    let delta=0
    let result=applyAngle(delta,!manualLeg)
    const hip=rest.joints[pelvis+1]
    for(let pass=0;pass<4;pass++){
      let extra=0
      for(const i of narrow){
        const gap=result.positions[i]*Math.sign(data.anchor[i])
        if(gap<.00042){
          const margin=Math.abs(rest.positions[i])
          const lever=Math.min(.38,Math.max(.08,hip-rest.positions[i+1]))
          const step=(.00063-gap)/lever
          const remainder=.0174533*(7.22*amount-delta)
          const secant=(.00063-gap)*remainder/Math.max(.0001,margin-gap)
          extra=Math.max(extra,step,secant)
        }
      }
      if(extra<1e-4)break
      delta=Math.min(7.22*amount,delta+extra*(pass===0?73:109))
      result=applyAngle(delta,!manualLeg)
    }
    if(repeatable)cache.set(rest,{delta,mode})
    return manualLeg?applyAngle(delta):result
  }
}
