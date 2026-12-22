import {footTests} from '../motion/foot-tests.js'
import {attr,button,div,h,pressed,span,titleRow,tool} from './ui.js'
import './foot-tests.css'

export function footTestsPanel(ctx){
  const m=ctx.motion
  const inspect=button('Anatomy',async()=>{
    try{
      const {openFootTissue}=await import('./foot-tissue.js')
      if(ctx.tab==='Feet'&&inspect.isConnected)await openFootTissue(ctx)
    }catch(error){ctx.error(error)}
  },'Bone','link','Inspect the current foot and its internal structures')
  const entries=[...Object.entries(footTests),['Footsie',{label:'Footsie 2'}]]
  const buttons=entries.map(([id,clip])=>{
    const pick=button(clip.label,async()=>{
      if(m.active&&m.id===id){m.play();return}
      if(ctx.crop!=='feet')ctx.focus('feet')
      // The native standing tests have a wider stance than the take.
      // Fit that pair once. Leave an intentionally isolated foot alone.
      const paired=ctx.side==='both'&&!ctx.footCloseUp&&!ctx.dom.references.active
      const entering=paired&&id!=='Footsie'&&(!m.active||m.id==='Footsie')
      if(entering)ctx.beforeFootTests=ctx.view.save('feet','both')
      await m.start(id,id==='FootStand'?0:1,0)
      if(!pick.isConnected||id!==m.id)return
      if(entering)ctx.view.focus('feet',null,false,'both')
      if(id==='Footsie'&&paired&&ctx.beforeFootTests){
        ctx.view.restore(ctx.beforeFootTests)
        ctx.beforeFootTests=null
      }
    },'','chip','Preview '+clip.label.toLowerCase()+' without editing the pose')
    pick.dataset.footTest=id
    return pick
  })
  const range=attr(h('input'),{type:'range',min:0,step:1,'aria-label':'Foot test frame'})
  range.oninput=()=>m.seek(Number(range.value)/m.footClip.fps)
  const play=tool('Play','Play foot test',()=>m.play())
  const pause=tool('Pause','Pause foot test',()=>m.pause())
  const stop=tool('Square','End foot test',()=>m.stop())
  const keep=tool('Check','Keep this frame',()=>m.keep())
  const time=span('foot-test-time')
  const bar=div('foot-test-bar',play,pause,range,time,keep,stop)
  const panel=div('stack',titleRow('Test motion',inspect),
    attr(div('chip-grid',buttons),{role:'group','aria-label':'Foot motion tests'}),bar)
  function refresh(){
    const active=m.feet&&(m.active||m.loading)
    bar.hidden=!active
    buttons.forEach((pick,i)=>pressed(pick,active&&entries[i][0]===m.id))
    if(!active)return
    const clip=m.footClip
    play.hidden=m.playing||m.loading
    pause.hidden=!m.playing
    keep.hidden=m.id!=='Footsie'
    keep.disabled=range.disabled=m.loading
    range.max=clip.length*clip.fps
    range.value=Math.round(m.time*clip.fps)
    time.textContent=m.loading?'…':m.time.toFixed(2)+' s'
  }
  m.bindFootStrip(panel,refresh)
  refresh()
  return panel
}
