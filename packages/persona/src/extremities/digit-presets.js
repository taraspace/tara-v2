import {digitControls} from './controls.js'
import {restProfile} from './rest-profile.js'

const sides=['left','right']
const identityKeys=new Set(['version','left','right'])
const restKeys=new Set(['enabled','curl','tip'])
const number=(value,min,max)=>Number.isFinite(value)?Math.min(max,Math.max(min,value)):0

// A portable identity includes only local dimensions, nail settings, skin
// detail and an optional gesture. Leave the supporting joints, measurements,
// global materials, accessories and animation tracks on the target character.
export function digitIdentities(part,fields,defaults,checked){
  const feet=part==='foot',area=feet?'Feet':'Hands',detailKey=part+'Detail'
  const support=new Set(feet?['ankleFlex','ankleRoll','ankleTurn','ballFlex','ballRoll','ballTurn','archFlex']:
    ['wristFlex','wristDeviation','wristTurn'])
  const controls=digitControls.filter(c=>c.area===area&&!support.has(c.id))
  const anatomy=controls.filter(c=>c.kind!=='pose'||c.group==='Sole')
  const bendKeys=new Set(controls.filter(c=>/toe(Mtp|Ip|Dip)$/.test(c.id)).map(c=>c.id))
  const digitKeys=new Set(controls.map(c=>c.id))
  const detailKeys=new Set(fields.map(c=>c.id))
  const sideKeys=new Set(feet?['digits','relax','detail']:['digits','detail'])

  function selected(side){
    if(side==='both')return sides
    if(!sides.includes(side))throw Error('Choose left, right or both '+area.toLowerCase()+'.')
    return [side]
  }
  function invalid(){throw Error('Invalid '+part+' identity.')}
  function checkKeys(record,allowed){
    if(!record||typeof record!=='object')invalid()
    const prototype=Object.getPrototypeOf(record)
    if(prototype!==Object.prototype&&prototype!==null)invalid()
    for(const key of Object.keys(record))if(!allowed.has(key))invalid()
  }

  function captureSide(source,side,detail){
    const digits={}
    // An authored zero bend locks the joint during airborne motion. Keep
    // the distinction between an unset control and an explicit zero.
    for(const {id,min,max} of controls){
      const raw=source?.[side]?.[id]??source?.[id]
      if(Number.isFinite(raw))digits[id]=number(raw,min,max)
    }
    return feet?{digits,relax:restProfile(source,side),detail}:{digits,detail}
  }
  function capture(state,side='both'){
    const [first,second]=selected(side)
    const detail=checked(state.look?.[detailKey])
    const read=key=>captureSide(state.digits,key,detail[key]??null)
    // Signed digit controls use mirrored joint-local frames. A single side
    // transfers to either limb without negating its angles.
    const left=read(first)
    return {version:1,left,right:second?read(second):structuredClone(left)}
  }

  function validateSide(input,side){
    checkKeys(input,sideKeys)
    const {digits,relax,detail}=input
    checkKeys(digits,digitKeys)
    for(const value of Object.values(digits))if(!Number.isFinite(value))invalid()
    if(feet){
      checkKeys(relax,restKeys)
      if(typeof relax.enabled!=='boolean'||!Number.isFinite(relax.tip)||!Array.isArray(relax.curl)
        ||relax.curl.length!==5||!Array.from(relax.curl).every(Number.isFinite))invalid()
    }
    if(detail!==null){
      checkKeys(detail,detailKeys)
      for(const value of Object.values(detail))if(!Number.isFinite(value))invalid()
    }
    return captureSide({[side]:{...digits,relax}},side,checked({[side]:detail})[side]??null)
  }
  function validate(identity){
    checkKeys(identity,identityKeys)
    if(identity.version!==1)throw Error('Unsupported '+part+' identity version.')
    return {version:1,left:validateSide(identity.left,'left'),right:validateSide(identity.right,'right')}
  }

  function apply(state,identity,side='both',{pose=feet}={}){
    const targets=selected(side)
    const preset=validate(identity)
    for(const key of targets){
      const {digits,relax,detail}=preset[key]
      const local=state.digits[key]??={}
      // Legacy shared controls also affect the opposite limb. Override
      // their values locally instead of deleting them on a one-sided edit.
      for(const {id,default:initial=0} of pose?controls:anatomy){
        if(digits[id]!=null)local[id]=digits[id]
        else if(state.digits[id]!=null)local[id]=initial
        else delete local[id]
      }
      if(feet)local.relax=relax
      if(detail){
        state.look[detailKey]??={}
        state.look[detailKey][key]=detail
      }else if(state.look[detailKey]){
        delete state.look[detailKey][key]
        if(!Object.keys(state.look[detailKey]).length)delete state.look[detailKey]
      }
    }
    return state
  }

  // Compare normalized entries during inspector refresh without copying
  // the project or materializing a second preset for every visible card.
  function same(state,identity,side='both',{pose=feet}={}){
    for(const key of selected(side)){
      const {digits,relax,detail}=identity[key]
      const local=state.digits?.[key]
      for(const {id,min,max,default:initial=0} of pose?controls:anatomy){
        const shared=state.digits?.[id],raw=local?.[id]??shared
        if(number(raw??initial,min,max)!==(digits[id]??initial))return false
        if(bendKeys.has(id)&&Number.isFinite(raw)!==(digits[id]!=null||shared!=null))return false
      }
      if(feet){
        const p=restProfile(state.digits,key)
        if(p.enabled!==relax.enabled||p.tip!==relax.tip||p.curl.some((v,i)=>v!==relax.curl[i]))return false
      }
      const current=state.look?.[detailKey]?.[key]
      if(!!current!==!!detail)return false
      if(detail)for(const {id} of fields){
        if((current[id]??defaults[key][id])!==detail[id])return false
      }
    }
    return true
  }
  return {capture,validate,apply,same}
}
