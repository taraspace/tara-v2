import {surfaceControls} from '../survey/surface.js'

// Only migrate untouched values in previews saved before local sculpting.
// Preserve the user's own changes at every other station.
const previous={
  350:[-17,3],375:[-17,4],395:[-8,3],420:[-1,5],451:[3,0],462:[2,-2],
  480:[8,-5],500:[0,-10],518:[-1,-6],541:[-4,-13],560:[-2,-9],580:[0,-5],
  613:[0,3],642:[-5,1],673:[-1.5,0],700:[0,4],745:[-11,8],792:[-9,9]
}
const firstFit={
  350:[-16,4],375:[-16,5],395:[-9,8],420:[0,7],451:[4,0],462:[3,-2],
  480:[6,-4],500:[1,-6],518:[0,-6],541:[-3,-9],560:[-2,-7],580:[0,-5],
  613:[1,2],642:[-4.5,1],673:[-1,3],700:[0,7],745:[-10,9],792:[-9,9]
}
const firstSurface={bustLift:14,bustSpan:14,bustDepth:3,bustFill:1,bustSize:-6,
  seatLift:13,seatDepth:2,belly:-8,shoulderSlope:9,softness:79}
export function sectionLabel(level){
  const region=level<190?'Head':level<270?'Neck':level<340?'Shoulders':level<440?'Chest':level<520?'Waist':level<710?'Pelvis':level<900?'Thigh':level<990?'Knee':level<1200?'Calf':level<1300?'Ankle':'Foot'
  return `${region} · y ${level+110} px`
}

export function mergeSections(defaults,saved){
  const shape=structuredClone(defaults)
  const migrate=!saved?.surface||!Object.hasOwn(saved.surface,'chestBlend')
  const previousBack=saved?.surface?.scapula==null
  const oldRows=saved?.surface?firstFit:previous
  if(Array.isArray(saved?.rows)){
    // Match by station so inserting another station never shifts saved edits.
    const rows=new Map(saved.rows.filter(Array.isArray).map(r=>[r[0],r]))
    for(const r of shape.rows){
      const row=rows.get(r[0])
      if(!row)continue
      for(const j of [1,2]){
        if(previousBack&&j===1&&(r[0]===0||r[0]===180)&&row[j]===-3)continue
        if(migrate&&oldRows[r[0]]?.[j-1]===row[j])continue
        if(Number.isFinite(row[j])&&Math.abs(row[j])<=30)r[j]=row[j]
      }
    }
  }
  for(const [id,,min,max] of surfaceControls){
    const v=saved?.surface?.[id]
    if(previousBack&&id==='backArc'&&v===8)continue
    if(migrate&&firstSurface[id]===v)continue
    if(Number.isFinite(v)&&v>=min&&v<=max)shape.surface[id]=v
  }
  return shape
}

// Edit a private copy so the preset and every other project stay unchanged.
export function sectionEditor(host,defaults,saved,onEdit){
  const panel=document.createElement('details')
  const axes=['Width','Depth']
  const options=defaults.rows.map(([level],i)=>{
    return `<option value="${i}">${sectionLabel(level)}</option>`
  })
  panel.innerHTML=`<summary>Reference sections</summary>
    <div class="pair"><select aria-label="Reference section">${options.join('')}</select><button type="button">Restore section</button></div>
    ${axes.map((name,i)=>`<div class="row"><div class="pair"><label for="section-${i}">${name} adjustment</label><output></output></div>
    <div class="track"><span>−30%</span><input type="range" id="section-${i}" min="-30" max="30" step=".5"><span>+30%</span></div></div>`).join('')}
    <div class="row">Levels use the original image coordinates. Each adjustment blends into neighboring sections.</div>`
  host.prepend(panel)
  const pick=panel.querySelector('select')
  const fields=[...panel.querySelectorAll('input')]
  const output=panel.querySelectorAll('output')
  let shape=mergeSections(defaults,saved)
  const sculpt=document.createElement('details')
  sculpt.innerHTML=`<summary>Torso shaping</summary>
    ${surfaceControls.map(([id,label,min,max,unit='mm'])=>`<div class="row">
      <div class="pair"><label for="surface-${id}">${label}</label><output></output></div>
      <div class="track"><span>${min}${unit}</span><input id="surface-${id}" type="range" min="${min}" max="${max}" step="1"><span>${max}${unit}</span></div>
    </div>`).join('')}
    <div class="row"><button type="button">Restore torso shaping</button></div>`
  host.prepend(sculpt)
  const inputs=sculpt.querySelectorAll('input'),labels=sculpt.querySelectorAll('output')
  surfaceControls.forEach(([id,,min,max],i)=>{
    inputs[i].oninput=()=>{
      shape.surface[id]=+inputs[i].value
      refresh();onEdit()
    }
  })
  sculpt.querySelector('button').onclick=()=>{
    shape.surface={...defaults.surface}
    refresh();onEdit()
  }
  function refresh(){
    surfaceControls.forEach(([id,,,,unit='mm'],i)=>{
      inputs[i].value=shape.surface[id]
      labels[i].textContent=shape.surface[id]+unit
    })
    const row=shape.rows[+pick.value]
    fields.forEach((input,i)=>{
      input.value=row[i+1]
      output[i].textContent=input.value+'%'
    })
  }
  fields.forEach((input,i)=>input.oninput=()=>{
    shape.rows[+pick.value][i+1]=+input.value
    refresh();onEdit()
  })
  panel.querySelector('button').onclick=()=>{
    shape.rows[+pick.value]=defaults.rows[+pick.value].slice()
    refresh();onEdit()
  }
  pick.value=String(defaults.rows.findIndex(r=>r[0]===462))
  pick.onchange=refresh
  refresh()
  return {
    get shape(){return shape},
    show(active){panel.hidden=sculpt.hidden=!active},
    reset(){shape=structuredClone(defaults);refresh()}
  }
}
