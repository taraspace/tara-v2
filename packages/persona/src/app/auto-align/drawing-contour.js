import {contourControls,contourProfiles} from '../../epic/contour.js'
import {folded} from '../../precision/solve/step.js'
import {supportFeet} from './contact.js'
import {solve} from './solve.js'

// Measure every source row at its pixel centre. Keep the inner and outer
// edges separate: expanding a calf and moving it outwards have different
// effects on the space between the legs.
function target(view){
  const {placement,mask,origin,stature,side}=view
  const unit=placement.height/mask.h
  const bottom=placement.y-origin.y+unit*.5
  const rows=[]
  for(let i=0;i<mask.h;i++){
    const t=(bottom+i*unit)/stature
    if(t<.08||t>.845)continue
    const cuts=view.cuts(t)
    if(!cuts.length)continue
    if(side){
      rows.push({i,key:'front',value:-cuts[0][0],weight:1})
      rows.push({i,key:'back',value:cuts.at(-1)[1],weight:1})
      continue
    }
    // Each unoccluded half contributes its own observations. Reversing
    // screen left and right in the rear view keeps asymmetric seams apart.
    for(const sign of [-1,1]){
      const half=cuts.map(([a,b])=>sign>0?[a,b]:[-b,-a]).filter(([,b])=>b>0)
      if(sign<0)half.reverse()
      if(!half.length)continue
      const [inside,outside]=half[0]
      const which=sign===1?1:0
      const add=(key,value,weight=1)=>rows.push({i,key,which,value,weight})
      if(t<.505)add('inner',Math.max(0,inside))
      if(t<.68||half.length>=2)add('outer',outside)
      if(t>.54&&half.length>=2){
        add('armIn',half[1][0])
        add('armOut',half.at(-1)[1])
      }
      if(t>=.68&&half.length===1){
        add('span',outside)
        if(t<.745)add('gap',-.001,.7)
      }
    }
  }
  // Weight steep shoulder sections by their normal distance. A vertical
  // change of a millimetre can move a horizontal cut by a centimetre.
  const previous=new Map()
  for(const r of rows){
    const key=r.key+r.which,last=previous.get(key)
    if(last&&r.i===last.i+1){
      const slope=Math.abs((r.value-last.value)/unit)
      r.weight/=Math.max(1,Math.min(8,slope))
    }
    previous.set(key,r)
  }
  return {view,rows,bottom,unit}
}

function line(n){
  const low=()=>new Float32Array(n).fill(Infinity)
  return {outer:new Float32Array(n),inner:low(),armIn:low(),armOut:new Float32Array(n)}
}

// For each oriented triangle, exactly one edge ascends through either
// half of its vertical span. The reverse edge belongs to the adjacent
// triangle. No projection depends on the order of the skin vertices.
export function contourSamples(body,positions,observation,triangles=body.triangles){
  const {view,bottom,unit,rows}=observation
  const {anchor}=body,{side,origin}=view,vertices=positions.length/3
  const n=view.mask.h,project=view.pointFor(),p=new Float32Array(vertices*2)
  const lo=rows[0].i,hi=rows.at(-1).i
  const halves=side?null:[line(n),line(n)]
  const profile=side?{front:new Float32Array(n).fill(-Infinity),back:new Float32Array(n).fill(-Infinity)}:null
  for(let i=0;i<vertices;i++){
    const point=project(positions,i)
    p[2*i]=point.x-origin.x
    p[2*i+1]=(point.y-origin.y-bottom)/unit
  }
  for(let i=0;i<triangles.length;i++){
    const a=triangles[i],b=triangles[i%3===2?i-2:i+1]
    const y=p[a*2+1],end=p[b*2+1]
    if(end<=y||end<=lo||y>hi)continue
    const x=p[a*2],dx=p[b*2]-x,dy=end-y
    for(let j=Math.max(lo,Math.ceil(y));j<=hi&&j<end;j++){
      const f=(j-y)/dy,v=x+f*dx
      if(side){
        profile.front[j]=Math.max(profile.front[j],-v)
        profile.back[j]=Math.max(profile.back[j],v)
      }else{
        const r=halves[+(v>=0)],u=Math.abs(v)
        const arm=anchor[a*3+1]>.75&&Math.abs(anchor[a*3]+f*(anchor[b*3]-anchor[a*3]))>.216
        if(arm){
          r.armIn[j]=Math.min(r.armIn[j],u)
          r.armOut[j]=Math.max(r.armOut[j],u)
        }else{
          r.inner[j]=Math.min(r.inner[j],u)
          r.outer[j]=Math.max(r.outer[j],u)
        }
      }
    }
  }
  return rows.map(({i,which,key,value,weight})=>{
    const r=side?profile:halves[which]
    const measured=key==='gap'?Math.max(value,r.armIn[i]-r.outer[i]):
      key==='span'?Math.max(r.armOut[i],r.outer[i]):r[key][i]
    if(!Number.isFinite(measured)||!measured&&key==='armOut')return 0
    const mm=1000*(measured-value)
    return weight*mm*Math.sqrt(2/(1+Math.hypot(1,mm/7)))
  })
}

export async function refineContour(ctx,state,views,progress,visible){
  const {body}=ctx
  if(!body.jointNames.includes('neck_02')||!views.every(v=>v.mask&&v.stature))return state
  const observations=views.map(target).filter(o=>o.rows.length>60)
  if(!observations.some(o=>!o.view.side))return state
  const depth=observations.some(o=>o.view.side)
  const model=s=>ctx.fitIdentity(false,s)
  const base=model(state),support=supportFeet(body,base,views)
  const scores=m=>views.map(v=>v.score(m))
  const before=scores(base)
  const fields=contourControls.filter(c=>c.id!=='backBlend'&&c.id!=='rearArm'&&c.axis!=='relief'&&c.axis!=='depth'&&(depth||c.axis!=='front'&&c.axis!=='back'))
  const params=fields.map(c=>({lo:c.min,hi:c.max}))
  const initial=fields.map(c=>state.detail.localContours?.[c.id]??0)
  const profiles=contourProfiles.filter(p=>fields.includes(p[0]))
  let best=state,gain=0
  const controls={params,initial,probe:.75,iterations:5,penalty:.15,quantum:.05,
    change(x){
      const contour={backBlend:100,rearArm:7,...state.detail.localContours}
      fields.forEach(({id},i)=>{
        if(x[i])contour[id]=+x[i].toFixed(2)
        else delete contour[id]
      })
      return {...state,detail:{...state.detail,localContours:contour}}
    },
    valid:(_,m)=>support.valid(m)&&!folded(body.triangles,base.restPositions,m.restPositions,body.vertexCount),
    observe(s,m){
      const improvement=scores(m).map((v,i)=>v-before[i])
      const total=improvement.reduce((a,b)=>a+b,0)
      if(improvement.every(x=>x>=-.00045)&&total>gain){
        gain=total
        best=s
      }
    }}
  function evaluate(s){
    const m=model(s)
    const positions=visible?visible(m).positions:m.positions
    const residual=observations.flatMap(o=>contourSamples(body,positions,o,visible?.triangles))
    // Penalize sudden changes between neighboring sections. This keeps a
    // fold, one-pixel ink noise or an obscured edge from making a dent.
    const value=c=>s.detail.localContours[c.id]??0
    for(const group of profiles)for(let i=1;i<group.length-1;i++)
      residual.push(1.4*(value(group[i-1])-2*value(group[i])+value(group[i+1])))
    return {model:m,residual}
  }
  await solve(controls,evaluate,(n,i,total)=>progress(total?'Measuring body contours · '+(i+1)+'/'+total:'Checking contours · '+n))
  return best
}
