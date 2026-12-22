import {freeToeBends,toeBendLocks} from '../dynamics/air-toes.js'
import {toes} from '../extremities/controls.js'
import {restProfile} from '../extremities/rest-profile.js'
import {sourceFootDetail} from '../extremities/foot-detail.js'
import {surfaceLooks} from './foot-detail-panel.js'
import {footLibrary} from './foot-library.js'
import {attr,button,div,info,pressed,section,slider,titleRow,toggle,tool} from './ui.js'
import {restoreKeys} from './reset.js'

const names=['Big toe','Second','Third','Fourth','Little']
const sides=ctx=>ctx.side==='both'?['left','right']:[ctx.side]

// Procedural starting points. Keep personal nail settings, authored poses
// and the rest of the body intact when auditioning foot identities.
const studies=[
  {label:'Slender',tip:'Tapered toes, defined tendons and a raised vein network',
    length:[8,4,2,-3,-6],width:[-5,-6,-5,-6,-4],pad:[.1,0,-.1,0,.1],
    heading:[4,2,1,0,-2],shape:{bigtoeProminence:1.7,bigtoeRestRoll:4,forefootWidth:-4,forefootTaper:5,toeSpacing:.6,archHeight:3},
    curl:[3,8,11,16,12],bend:36},
  {label:'Curled',tip:'Long second toe, pale knuckles and three tucked toes on lift',
    length:[0,10,5,2,-3],width:[1,-5,-4,-3,-4],pad:[.2,.1,.2,.3,.1],
    heading:[2,1,0,-1,-2],shape:{bigtoeProminence:.6,bigtoeRestRoll:2,forefootWidth:-3,forefootTaper:1,toeSpacing:.5,archHeight:2},
    curl:[2,6,28,32,18],bend:57},
  {label:'Rounded',tip:'Soft pads, fuller tips and more warmth around the joints',
    length:[-4,2,6,7,4],width:[4,2,2,3,3],pad:[.9,.8,.9,.8,.7],
    heading:[1,0,0,1,-1],shape:{bigtoeProminence:.4,bigtoeRestRoll:-2,forefootWidth:5,forefootTaper:-4,toeSpacing:1,archHeight:0},
    curl:[5,10,12,14,11],bend:32}
]
export function liftButtons(ctx){
  const buttons=sides(ctx).map(side=>{
    const b=button('',()=>ctx.footLift.toggle(side),'Footprints','secondary fill','Preview a small leg lift without changing the pose')
    const label=document.createElement('span')
    b.append(label)
    ctx.watch(()=>{
      const on=ctx.footLift.side===side
      pressed(b,on)
      label.textContent=(on?'Lower ':'Lift ')+side+(ctx.side==='both'?'':' foot')
    })
    return b
  })
  const angles=[['Instep','dorsal'],['Toe tips','toes'],['Profile','profile']]
  const cameras=angles.map(([label,angle])=>button(label,()=>{
    const side=ctx.footLift.side??(ctx.side==='both'?'left':ctx.side)
    ctx.footLift.closeUp(angle,side)
  },'','chip','Close view of the '+label.toLowerCase()))
  return div('stack',attr(div('split',buttons),{role:'group','aria-label':'Foot lift preview'}),
    attr(div('chip-grid',cameras),{role:'group','aria-label':'Foot close-ups'}))
}
export function footStudies(ctx){
  const buttons=studies.map(({label,tip,length,width,pad,heading,shape,curl,bend},i)=>button(label,()=>ctx.edit(s=>{
    for(const side of sides(ctx)){
      const d=s.digits[side]
      Object.assign(d,shape)
      // Preserve individually configured plates and polish. For a bare
      // starting foot add a thin, satin plate fitted to the posed nail bed.
      if(d.toePlates==null&&s.digits.toePlates==null){
        d.toePlates=100
        d.toePlateGloss??=s.digits.toePlateGloss??-25
        toes.forEach(toe=>{
          const k=toe+'NailThickness'
          d[k]??=s.digits[k]??-.1
        })
      }
      toes.forEach((toe,k)=>{
        d[toe+'Length']=length[k]
        d[toe+'Width']=width[k]
        d[toe+'Pad']=pad[k]
        d[toe+'Heading']=heading[k]
      })
      d.relax={enabled:restProfile(s.digits,side).enabled,curl:curl.slice(),tip:bend}
      s.look.footDetail??={}
      s.look.footDetail[side]={...sourceFootDetail[side],...surfaceLooks[i].values}
    }
  }),'','chip',tip))
  return div('stack',footLibrary(ctx),titleRow('Quick shapes'),div('chip-grid',buttons))
}
export function restPanel(ctx){
  const active=sides(ctx)
  const read=(s,side)=>restProfile(s.digits,side)
  const write=(fn,phase)=>ctx.edit(s=>{
    for(const side of active){
      const p=read(s,side)
      fn(p)
      s.digits[side].relax=p
    }
    if(phase==='drag')ctx.footLift.refresh()
  },phase,{scene:phase!=='drag'})
  const auto=toggle('Relax in motion',false,v=>write(p=>{p.enabled=v}))
  const check=auto.querySelector('input')
  const warning=info('')
  const free=button('Free toe bends',()=>ctx.edit(s=>{
    for(const side of active){
      if(read(s,side).enabled&&toeBendLocks(s.digits,side).some(Boolean))freeToeBends(s.digits,side)
    }
  }),'LockKeyholeOpen','secondary fill','Clear manual toe bends, curl and lift on the listed feet. Keep animation keys.')
  ctx.watch(()=>{
    const enabled=active.filter(side=>read(ctx.s,side).enabled)
    check.checked=enabled.length===active.length
    check.indeterminate=enabled.length>0&&!check.checked
    const locked=[]
    for(const side of enabled){
      const flags=toeBendLocks(ctx.s.digits,side)
      if(flags.some(Boolean))locked.push(side+' foot ('+names.filter((_,i)=>flags[i]).join(', ')+')')
    }
    free.hidden=!locked.length
    warning.textContent=locked.length?'Manual poses block relaxation on the '+locked.join(' and the ')+'. Clear these bends, curl and lift to allow relaxation. Animation keys still apply.':''
  })
  const reset=tool('RotateCcw','Reset resting toes',e=>{
    e.preventDefault()
    ctx.edit(s=>{
      for(const side of active)restoreKeys(s.digits[side],ctx.origin.state.digits[side],['relax'])
    })
  },'reset-section')
  const controls=[...names,'End bend'].map((label,i)=>{
    const get=p=>i===5?p.tip:p.curl[i]
    const set=(p,v)=>{if(i===5)p.tip=v;else p.curl[i]=v}
    return slider(ctx,{label,min:i===5?0:-20,max:i===5?100:i===4?37:42,unit:i===5?'%':'°',step:1},
      ()=>get(read(ctx.s,active[0])),(v,phase)=>write(p=>set(p,v),phase),{
        aria:'Resting toes '+label,saved:s=>active.map(side=>get(read(s,side))),
        restore:base=>ctx.edit(s=>{
          for(const side of active){
            const p=read(s,side)
            set(p,get(read(base,side)))
            s.digits[side].relax=p
          }
        })
      })
  })
  return section(ctx,'Resting toes',[auto,info('Lift always previews these settings. Enable motion to relax free toes in supported animations.'),warning,free,...controls],false,reset)
}
