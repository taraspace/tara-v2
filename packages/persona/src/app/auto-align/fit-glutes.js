import {gluteControls,gluteSettings} from '../../epic/glutes.js'
import {maskEdges,meshSpan,refineEdge} from './geometry.js'
import {solve} from './solve.js'

// One side photo constrains depth but cannot distinguish left and right.
// Apply the same delta to both, respecting each side's limits. Keep the
// artist's lateral distribution, hip width, fold, lift and simulation.
function profileControls(state){
  const source=state.detail.glutes??{}
  const params=[]
  for(const [id,unit,limit] of [['projection',.5,14],['roundness',5,110],['upper',3,65],['lower',3,65]]){
    const {min,max,step}=gluteControls.find(c=>c.id===id)
    const left=source.left?.[id]??0,right=source.right?.[id]??0
    const lo=Math.max(-limit,min-left,min-right),hi=Math.min(limit,max-left,max-right)
    if(lo<hi)params.push({id,lo:lo/unit,hi:hi/unit,unit,step})
  }
  return {params,probe:2,quantum:.2,iterations:5,refresh:2,penalty:.006,
    change(x){
      const glutes={...source}
      for(const side of ['left','right']){
        const edit=glutes[side]={...source[side]}
        params.forEach(({id,unit,step},i)=>{
          const d=step*Math.round(x[i]*unit/step)
          if(d)edit[id]=(edit[id]??0)+d
        })
      }
      const detail={...state.detail,glutes:gluteSettings(glutes)}
      if(!detail.glutes)delete detail.glutes
      return {...state,detail}
    }}
}

// Sample the connected rear contour in the calibrated camera. Bound
// the window by the projected leg length so it follows body scale.
function observations(body,m,frame){
  const {placement,point,inside,xy}=frame
  function center(bone){
    const a=point(m.joints,body.jointNames.indexOf(bone+'_l'))
    const b=point(m.joints,body.jointNames.indexOf(bone+'_r'))
    return {x:(a.x+b.x)/2,y:(a.y+b.y)/2}
  }
  const hip=center('thigh'),leg=hip.y-center('calf').y
  if(!(leg>.26&&leg<.65))return []
  const rows=[]
  for(let i=-13;i<=11;i++){
    const axis={x:hip.x,y:hip.y+i*leg/54,nx:1,ny:0}
    const x=(axis.x-placement.x)/placement.height,y=(axis.y-placement.y)/placement.height-.5
    const mask=maskEdges({...axis,x,y},inside)
    if(!mask)continue
    const span=meshSpan(axis,xy,body.triangles)
    if(!span||Math.abs(span.left.d-mask.lo*placement.height)>.05)continue
    // Skip a model arm or hand crossing the projected rear edge.
    const j=3*span.right.a
    if(Math.abs(body.anchor[j])>.215||body.anchor[j+2]>0||body.anchor[j+1]<.73||body.anchor[j+1]>1.05)continue
    const target=(refineEdge(frame,x+mask.hi,y,1)-x)*placement.height
    if(Math.abs(target-span.right.d)>.03)continue
    rows.push({axis,target,i})
  }
  return rows
}

export async function fitGlutes(state,body,side,model,scores,baseline,progress){
  await progress('Checking glute profile',true)
  const initial=model(state)
  const rows=observations(body,initial,side.hipFrame(initial))
  if(rows.length<17||rows[0].i>-8||rows.at(-1).i<7)return
  const controls=profileControls(state)
  if(!controls.params.length)return
  const before=scores(initial)
  function errors(m){
    const {xy}=side.hipFrame(m)
    return rows.map(({axis,target})=>{
      const span=meshSpan(axis,xy,body.triangles)
      return span?1000*(span.right.d-target):60
    })
  }
  const mean=e=>e.reduce((sum,d)=>sum+Math.abs(d),0)/e.length
  const gapBefore=mean(errors(initial))
  if(gapBefore<1.25)return
  let best
  controls.observe=(candidate,m,x,end)=>{
    const gapAfter=mean(errors(m))
    if(gapAfter>gapBefore*.85||gapBefore-gapAfter<.5||best&&end>=best.info.end)return
    // This local curve occupies very few pixels in the full-body mask.
    // Use dense profile error for acceptance and every view as a guard.
    const after=scores(m)
    if(before.some((s,i)=>s!=null&&(after[i]<s-.001||after[i]<baseline[i]-.002)))return
    const changed=controls.params.filter(({id})=>(state.detail.glutes?.left?.[id]??0)!==(candidate.detail.glutes?.left?.[id]??0)).length
    best={state:candidate,info:{mode:'glutes',changed,end,before,after,gapBefore,gapAfter,count:rows.length}}
  }
  const result=await solve(controls,s=>{
    const m=model(s),e=errors(m)
    // Robust distances tolerate a seam. Differences over three rows
    // also constrain the two slopes instead of only the deepest point.
    const residual=e.map(d=>.5*d*Math.sqrt(2/(1+Math.hypot(1,d/5))))
    for(let i=3;i<rows.length;i++)if(rows[i].i-rows[i-3].i===3)
      residual.push(.24*(e[i]-e[i-3]))
    // Absolute prior across repeated runs. Do not compound target
    // displacement at both extremes just to fit a trouser seam.
    for(const id of ['upper','lower','roundness']){
      const value=s.detail.glutes?.left?.[id]??0
      residual.push(Math.max(0,Math.abs(value)-80)*.18)
    }
    return {model:m,residual}
  },()=>progress('Fitting glute profile'))
  if(best)best.info.start=result.start
  return best
}
