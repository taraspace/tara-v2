// Fitted world-space FK with all the sparse skin weights intact.
import {Matrix4,Quaternion,Vector3} from 'three'
import {skinForShape} from './skin.js'
export {loadPoseSkin} from './skin.js'
import {configure,poseIds} from './poses.js'
import {createCorrectives} from './correctives.js'
import {prepareFootLock} from './legs.js'
import {createClearance} from './clearance.js'
export {poseIds}

export function createPoser(data,corrections){
  const {jointNames,parents}=data
  const updateSkin=skinForShape(data)
  const count=jointNames.length
  const result={
    positions:new Float32Array(data.anchor.length),joints:new Float32Array(count*3),
    rotations:new Float32Array(count*4),poseEuler:new Float64Array(count*3),skin:null
  }
  const {positions,joints,rotations}=result
  const make=f=>Array.from({length:count},f)
  const q=make(()=>new Quaternion()),world=make(()=>new Quaternion())
  const bind=make(()=>new Quaternion()),origin=make(()=>new Vector3())
  const mat=make(()=>new Matrix4()),palette=new Float64Array(count*12)
  const parent=new Quaternion(),d=new Float64Array(9*count),t=new Vector3(),r=new Quaternion(),s=new Vector3(),inv=new Matrix4()
  const angles=configure(data),correct=createCorrectives(corrections)
  const clearance=createClearance(data),control=d.slice(),lock=prepareFootLock(data)
  // Flat (channel, radians) pairs reused across solves; no per-call garbage.
  const manual=[]
  let local
  function forward(rest){
    for(let i=0;i<count;i++){
      origin[i].fromArray(rest.joints,3*i)
      bind[i].fromArray(rest.rotations,4*i).normalize()
      const p=parents[i],k=9*i
      t.copy(origin[i]);r.copy(bind[i])
      if(p>=0&&p!==i){
        parent.copy(bind[p]).conjugate()
        t.sub(origin[p]).applyQuaternion(parent)
        r.premultiply(parent)
      }
      t.x+=d[k];t.y+=d[k+1];t.z+=d[k+2]
      s.set(1+d[k+6],1+d[k+7],1+d[k+8])
      r.multiply(q[i])
      if(result.localTRS){
        t.toArray(local,10*i);r.toArray(local,10*i+3);s.toArray(local,10*i+7)
      }
      mat[i].compose(t,r,s)
      world[i].copy(r)
      if(p>=0&&p!==i){mat[i].premultiply(mat[p]);world[i].premultiply(world[p])}
      world[i].normalize().toArray(rotations,4*i)
      const e=mat[i].elements
      joints[i*3]=e[12];joints[i*3+1]=e[13];joints[i*3+2]=e[14]
      const b=inv.compose(origin[i],bind[i],s.set(1,1,1)).invert().premultiply(mat[i]).elements
      for(let j=0;j<3;j++){
        const k=12*i+j*4
        palette[k]=b[j];palette[k+1]=b[j+4];palette[k+2]=b[j+8];palette[k+3]=b[j+12]
      }
    }
  }
  function deform(rest){
    const {offsets,jointIds,weights}=result.skin
    const a=rest.positions,P=palette
    for(let i=0,k=0;k<a.length;i++,k+=3){
      const x=a[k],y=a[k+1],z=a[k+2]
      const start=offsets[i],end=offsets[i+1]
      let u=0,v=0,w=0
      if(end-start===1){
        // Rigid vertices carry one weight. Skip the accumulation loop.
        const h=start,weight=weights[h],j=jointIds[h]*12
        if(weight===1){
          u+=P[j]*x+P[j+1]*y+P[j+2]*z+P[j+3]
          v+=P[j+4]*x+P[j+5]*y+P[j+6]*z+P[j+7]
          w+=P[j+8]*x+P[j+9]*y+P[j+10]*z+P[j+11]
        }else{
          u+=weight*(P[j]*x+P[j+1]*y+P[j+2]*z+P[j+3])
          v+=weight*(P[j+4]*x+P[j+5]*y+P[j+6]*z+P[j+7])
          w+=weight*(P[j+8]*x+P[j+9]*y+P[j+10]*z+P[j+11])
        }
      }else for(let h=start;h<end;h++){
        const j=jointIds[h]*12,weight=weights[h]
        u+=weight*(P[j]*x+P[j+1]*y+P[j+2]*z+P[j+3])
        v+=weight*(P[j+4]*x+P[j+5]*y+P[j+6]*z+P[j+7])
        w+=weight*(P[j+8]*x+P[j+9]*y+P[j+10]*z+P[j+11])
      }
      positions[k]=u;positions[k+1]=v;positions[k+2]=w
    }
  }
  return function pose(rest,poseId='a',options={}){
    if(!poseIds.includes(poseId))throw new RangeError('Unknown body pose '+poseId)
    // Corrective joints have nonuniform scale. Decomposing a child world
    // matrix loses shear inherited from an ancestor, so expose exact local
    // channels on request before the world transforms are concatenated.
    result.localTRS=options.captureLocal?(local??=new Float64Array(10*count)):null
    result.balancedShoulders=options.detail?.balancedShoulders===1
    result.skin=options.previewSkin??updateSkin(rest.globals,options.dynamicSkin!==false)
    if((poseId==='a'||options.amount===0)&&!options.angles&&!options.channels&&!options.poseOffsets){
      result.skinMatrices=null;result.localTRS=null
      result.poseEuler.fill(0)
      positions.set(rest.positions);joints.set(rest.joints);rotations.set(rest.rotations)
    }else{
      result.skinMatrices=palette
      if(options.channels)d.set(options.channels)
      else angles(d,poseId,options,rest)
      const active=options.clearance??(options.correctives!==false&&!options.poseOffsets)
      // Fit the preset first. Automatic foot locks and arm clearance must
      // not counteract a manual reach, or shift the opposite support leg.
      const supports=poseId==='stride'||poseId==='squat'||poseId==='contrapposto'
      manual.length=0
      if(active&&!options.channels){
        const edits=options.manualAngles??options.angles??{}
        // A standing drawing fit authors the whole arm away from the torso.
        // Solve clearance with the preset gesture too. A curled finger on
        // the unadjusted arm would otherwise move the fitted shoulder.
        const fitted=poseId==='relaxed'&&options.fittedArms
        for(const [id,value] of Object.entries(edits)){
          if(!/^(upperarm|lowerarm|hand)_[lr]$/.test(id)&&!(supports&&/^(thigh|calf|foot)_[lr]$/.test(id))){
            if(!fitted||!/^(thumb|index|middle|ring|pinky)_/.test(id))continue
            if(!edits['upperarm'+id.slice(-2)])continue
          }
          const i=jointNames.indexOf(id)
          if(i<0)continue
          for(let j=0;j<3;j++)if(value[j]){
            const k=9*i+3+j,r=value[j]*Math.PI/180
            manual.push(k,r);d[k]-=r
          }
        }
      }
      control.set(d)
      const solve=()=>{
        for(let i=0;i<count;i++)for(let k=0;k<3;k++)result.poseEuler[3*i+k]=d[9*i+3+k]
        correct.evaluate(d,q,rest.globals,options.correctives!==false,result.balancedShoulders?data:null)
        forward(rest)
        deform(rest)
      }
      solve()
      if(active){
        const lockFoot=supports&&options.lockFeet!==false&&lock(rest,result,control)
        const adjust=poseId!=='sitting'&&clearance.placeArms(positions,joints,control)
        if(adjust||lockFoot||manual.length){
          for(let m=0;m<manual.length;m+=2)control[manual[m]]+=manual[m+1]
          d.set(control)
          solve()
        }
        // Reference geometry must remain reproducible by the exported skeleton.
        if(options.surfaceRelief??!options.reference)clearance.relief(positions,palette,control)
      }
    }
    if(options.ground===false)return result
    let floor=Infinity
    for(let i=1;i<positions.length;i+=3)floor=Math.min(floor,positions[i])
    if(floor){
      if(result.localTRS)local[1]-=floor
      for(let i=1;i<positions.length;i+=3)positions[i]-=floor
      for(let i=1;i<joints.length;i+=3)joints[i]-=floor
    }
    return result
  }
}
export {createBindCleanup} from './cleanup.js'
