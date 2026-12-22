import {extent} from '../../math/mesh.js'
import {axialDrawing} from './drawing.js'
import {digitControls,toes} from '../../extremities/controls.js'
import {proportions,editProportions} from '../../epic/proportions.js'
import {folded} from '../../precision/solve/step.js'
import {supportFeet} from './contact.js'
import {crossedFaces} from './drawing-intersections.js'
import {solve} from './solve.js'

const count=32,step=.0025
// Keep the two feet separate even in a symmetric solve. A back projection
// reverses screen left and right. A profile observes their combined depth.
export function footRows(body,positions,height){
  const rows=Array.from({length:count},()=>[Infinity,-Infinity,Infinity,-Infinity,Infinity,-Infinity])
  const t=body.triangles,dy=height*step
  for(let i=0;i<t.length;i++){
    const a=t[i]*3,b=t[i%3===2?i-2:i+1]*3
    const lo=positions[a+1],hi=positions[b+1]
    if(lo>=hi||lo>count*dy)continue
    for(let j=Math.max(1,Math.ceil(lo/dy));j<=count&&j*dy<hi;j++){
      const u=(j*dy-lo)/(hi-lo),row=rows[j-1]
      const x=positions[a]+u*(positions[b]-positions[a])
      const z=-(positions[a+2]+u*(positions[b+2]-positions[a+2]))
      const k=x<0?0:2
      row[k]=Math.min(row[k],x);row[k+1]=Math.max(row[k+1],x)
      row[4]=Math.min(row[4],z);row[5]=Math.max(row[5],z)
    }
  }
  return rows
}

function observations(views){
  const out=[]
  for(const view of views)for(let i=0;i<count;i++){
    const cuts=view.cuts((i+1)*step)
    if(!cuts.length)continue
    if(view.side){
      // A raised far foot can hide the slope of the nearer instep. Weight
      // heel and near-ground toe much more strongly than this envelope.
      out.push([i,4,cuts[0][0],i<5?1.8:i<25?.35:.85],[i,5,cuts.at(-1)[1],i?1:.1])
    }else{
      if(cuts.length!==2||cuts[0][1]>=0||cuts[1][0]<=0)continue
      const edges=cuts.flat()
      if(view.angle==='Back')edges.reverse()
      edges.forEach((x,k)=>out.push([i,k,view.angle==='Back'?-x:x,i<3&&view.angle==='Back'?.25:1]))
    }
  }
  return out
}

// The outer profile can be the far foot, lifted in projection by the
// camera. Accept the inner line only for a continuous sloping instep with
// clear separation from both boundaries. Fine toe lines end much sooner.
export function instepTrace(view,levels,targets){
  const {ink,placement}=view
  if(!ink||!placement?.camera)return []
  const {w,h,origin,g,stature}=ink,scale=placement.height/h,mid=w/2
  if(scale>stature/320)return []
  let run=[],best=[]
  for(let j=levels.length-1;j>=0;j--){
    const y=levels[j],r=targets[j]
    if(!r||y>.073*stature||y<.019*stature)continue
    const line=Math.floor(h-(y+origin.y-placement.y)/scale)
    if(line<0||line>=h)continue
    const left=mid+(r[0]+origin.x-placement.x+.006*stature)/scale
    const right=mid+(r[1]+origin.x-placement.x-.021*stature)/scale
    const prev=run.at(-1)
    if(prev&&prev.j-j>3)run=[]
    for(let x=Math.max(0,Math.ceil(left));x<Math.min(w,right);x++){
      if(g[line*w+x]>130)continue
      const first=x
      while(x+1<w&&g[line*w+x+1]<=130)x++
      if((x-first+1)*scale>.006*stature)continue
      const pos=placement.x-origin.x+((first+x+1)*.5-mid)*scale
      if(run.length){
        const gap=levels[prev.j]-y
        if(pos-prev.pos>gap*1.5||prev.pos-pos>gap*4)continue
      }
      run.push({j,pos})
      if(run.length>best.length)best=run
      break
    }
  }
  if(best.length<12||levels[best[0].j]-levels[best.at(-1).j]<.028*stature||
    best[0].pos-best.at(-1).pos<.025*stature)return []
  return best
}

// Five visible toe tips have six dark boundaries. Require the same five
// plausible widths on several neighbouring rows, on *both* feet. Reject
// breaks in the outline, merged toes and any obscured or oblique stance.
export function toeCenters(view){
  if(view.angle!=='Front'||!view.mask?.green)return
  const {green,w,h,rows,bottom}=view.mask,{stature,origin,placement:p}=view
  const scale=p.height/h,size=stature/scale
  if(!(scale>0&&size>=600&&size<=1.1*h))return
  const out=[]
  for(const side of [0,1]){
    const points=[]
    for(let j=bottom-1;j>=0&&j>bottom-.025*size;j--){
      if(rows[j]?.length!==2)continue
      const [lo,hi]=rows[j][side],ink=[]
      for(let x=lo;x<hi;x++){
        if(green[j*w+x]>130)continue
        const first=x
        while(x+1<hi&&green[j*w+x+1]<=130)x++
        if(x-first>=.005*size){ink.length=0;break}
        ink.push((x+first+1)/2)
      }
      if(ink.length!==6||ink[0]-lo>.003*size||hi-ink[5]>.003*size)continue
      if(side===0)ink.reverse()
      const widths=ink.slice(1).map((x,i)=>Math.abs(x-ink[i])/size)
      if(widths.some(a=>a<.0035||a>.022)||widths[0]<widths[4])continue
      points.push(ink.slice(1).map((x,i)=>p.x-origin.x+((x+ink[i])/2-w/2)*scale))
    }
    if(points.length<3)return
    for(let i=0;i<5;i++){
      const xs=points.map(p=>p[i])
      if(Math.max(...xs)-Math.min(...xs)>.005*stature)return
      out.push(xs.reduce((a,b)=>a+b)/xs.length)
    }
  }
  return out
}

function toeTargets(body,view,vertices){
  const targets=toeCenters(view)
  const {jointNames,offsets,jointIds,weights}=body
  if(!targets||!jointIds||!offsets||!weights)return []
  const marks=targets.map((x,i)=>({x,ids:[],bone:jointNames.indexOf(toes[i%5]+'_02_'+(i<5?'r':'l'))}))
  for(const k of vertices)for(let i=offsets[k];i<offsets[k+1];i++){
    if(weights[i]>.7)marks.find(m=>m.bone===jointIds[i])?.ids.push(k)
  }
  return marks.every(t=>t.ids.length)?marks:[]
}

// A horizontal scan misses the sole at grazing angles and amplifies
// tiny y differences near the toe tips. Measure the underside and the
// visible tops of the feet independently in vertical image strips.
function columnTargets(targets,dy,side){
  const points=targets.flat().filter(Number.isFinite)
  if(!points.length)return
  const start=Math.min(...points)+dy*.5
  const n=Math.ceil((Math.max(...points)-start)/dy)
  if(n<3)return
  const lo=new Float64Array(n).fill(Infinity),hi=new Float64Array(n).fill(-Infinity)
  targets.forEach((row,j)=>{
    if(!row)return
    for(let k=0;k<row.length;k+=2){
      const a=Math.ceil((row[k]-start)/dy),b=Math.ceil((row[k+1]-start)/dy)
      for(let i=a;i<b;i++){
        lo[i]=Math.min(lo[i],j-.5)
        hi[i]=Math.max(hi[i],j+.5)
      }
    }
  })
  const obs=[]
  for(let i=1;i<n-1;i++){
    if(hi[i]-lo[i]<2)continue
    for(const [k,line] of [lo,hi].entries()){
      if(!Number.isFinite(line[i-1]+line[i+1])||line[i]>targets.length-3)continue
      const slope=(line[i+1]-line[i-1])*.5
      obs.push([i,k,line[i],(side?1.4:1.1)/Math.sqrt(1+slope*slope)])
    }
  }
  return {start,n,obs,min:lo,max:hi}
}

function contourGap(d,w){
  return Number.isFinite(d)?w*d/Math.sqrt(Math.hypot(1,d/7)):w*8
}

function verticalGaps(c,px,py,edges,dy,residual){
  if(!c)return
  const {start,min,max,n,obs}=c
  min.fill(Infinity);max.fill(-Infinity)
  for(let i=0;i<edges.length;i+=2){
    const a=edges[i],b=edges[i+1]
    const lo=(px[a]-start)/dy,hi=(px[b]-start)/dy
    if(lo>=hi||lo>=n||hi<=0)continue
    const slope=(py[b]-py[a])/(hi-lo)
    for(let j=Math.max(0,Math.ceil(lo));j<n&&j<hi;j++){
      const y=py[a]+(j-lo)*slope
      if(y<min[j])min[j]=y
      if(y>max[j])max[j]=y
    }
  }
  for(const [i,k,y,w] of obs){
    const d=1000*dy*((k?max[i]:min[i])-y)
    residual.push(contourGap(d,w))
  }
}

// A pitched camera changes which toe is lowest and can reveal the far
// heel. Project the two feet independently at the actual image rows.
function projectedFeet(body,views,height){
  const {anchor,triangles}=body
  const vertices=[],edges=[]
  for(let i=0;i<anchor.length;i+=3)if(anchor[i+1]<.28)vertices.push(i/3)
  for(let i=0;i<triangles.length;i++){
    const a=triangles[i],b=triangles[i%3===2?i-2:i+1]
    if(anchor[3*a+1]<.28&&anchor[3*b+1]<.28)edges.push(a,b)
  }
  const px=new Float64Array(anchor.length/3),py=px.slice()
  const scans=views.map(v=>{
    const {origin,placement:p}=v
    const pitch=p.height/v.pixel
    const dy=Math.max(pitch,.00088*height)
    const start=p.y-origin.y+(Math.ceil((origin.y-p.y-.018*height)/pitch-.5)+.5)*pitch
    const levels=Array.from({length:Math.ceil(.108*height/dy)},(_,i)=>start+i*dy)
    const targets=levels.map(y=>{
      const cuts=v.cuts(y/v.stature)
      if(!cuts.length)return
      if(v.side)return [cuts[0][0],cuts.at(-1)[1]]
      if(cuts.length!==2||cuts[0][1]>=0||cuts[1][0]<=0)return
      return cuts.flat()
    })
    // Include the two furthest profile points explicitly. The near
    // and far toes may reach their tips on different image rows.
    let toe=Infinity,heel=-Infinity
    if(v.side)for(let j=0;j<levels.length;j++){
      const r=targets[j]
      if(!r||levels[j]>.046*height)continue
      toe=Math.min(toe,r[0])
      heel=Math.max(heel,r[1])
    }
    const obs=[]
    if(v.side)for(const {j,pos} of instepTrace(v,levels,targets))obs.push([j,2,pos,1.3])
    targets.forEach((r,j)=>{
      if(!r)return
      r.forEach((x,k)=>{
        const a=targets[j-1]?.[k]??x,b=targets[j+1]?.[k]??x
        const slope=(b-a)/(2*dy)
        const weight=(v.side?1.3:1)/Math.sqrt(1+slope*slope)
        obs.push([j,k,x,weight])
      })
    })
    return {v,start,dy,obs,toe,heel,cols:columnTargets(targets,dy,v.side),
      marks:toeTargets(body,v,vertices),rows:levels.map(()=>new Float64Array(4))}
  })
  const q={}
  return m=>{
    const residual=[]
    for(const {v,start,dy,rows,obs,marks,cols,toe,heel} of scans){
      const project=v.pointFor(m)
      for(const k of vertices){
        const p=project(m.positions,k,q)
        px[k]=p.x-v.origin.x;py[k]=(p.y-v.origin.y-start)/dy
      }
      for(const r of rows){r[0]=r[2]=Infinity;r[1]=r[3]=-Infinity}
      for(let i=0;i<edges.length;i+=2){
        const a=edges[i],b=edges[i+1],lo=py[a],hi=py[b]
        if(lo>=hi||lo>=rows.length||hi<=0)continue
        const dx=(px[b]-px[a])/(hi-lo)
        for(let j=Math.max(0,Math.ceil(lo));j<rows.length&&j<hi;j++){
          const x=px[a]+(j-lo)*dx,r=rows[j]
          const k=v.side||x<0?0:2
          if(x<r[k])r[k]=x
          if(x>r[k+1])r[k+1]=x
          if(v.side&&anchor[a*3]>0&&x<r[2])r[2]=x
        }
      }
      if(Number.isFinite(toe)){
        let tip=Infinity,rear=-Infinity
        for(let j=0;j<rows.length&&start+j*dy<.046*height;j++){
          tip=Math.min(tip,rows[j][0])
          rear=Math.max(rear,rows[j][1])
        }
        residual.push(Number.isFinite(tip)?4*1000*(tip-toe):0,Number.isFinite(rear)?3*1000*(rear-heel):0)
      }
      verticalGaps(cols,px,py,edges,dy,residual)
      for(const {ids,x} of marks){
        let lo=Infinity,hi=-Infinity
        for(const k of ids){lo=Math.min(lo,px[k]);hi=Math.max(hi,px[k])}
        // One distal landmark represents a whole pad. Give it the same
        // influence as thirty-six silhouette samples around that toe.
        residual.push(6*1000*((lo+hi)*.5-x))
      }
      for(const [j,k,x,w] of obs){
        const gap=1000*(rows[j][k]-x)
        residual.push(contourGap(gap,w))
      }
    }
    return residual
  }
}

function parameters(state,profile,pose,calibrated,visibleToes){
  const sites=['left','right']
  const params=[]
  const add=(c,values,write,limit)=>{
    params.push({lo:Math.max(-limit,c.min-Math.min(...values)),hi:Math.min(limit,c.max-Math.max(...values)),write})
  }
  for(const id of ['ankleWidth','heelWidth','archWidth','forefootWidth','forefootTaper',
    ...(profile?['ankleDepth','heelDepth','instepFullness','ballDepth']:[]),...(pose?['ankleTurn']:[]),
    ...(profile&&visibleToes?['bigtoeLength','indextoeLength','bigtoeHeading','littletoeHeading']:[]),
    ...(calibrated?['ankleOffset','ankleBone','innerBall','outerBall','archBend']:[]),
    ...(calibrated&&pose?['ballTurn']:[])]){
    const c=digitControls.find(c=>c.id===id)
    const values=sites.map(k=>state.digits[k]?.[id]??state.digits[id]??0)
    add(c,values,(s,d)=>{
      if(values[0]===values[1]){
        s.digits[id]=+(values[0]+d).toFixed(2)
        for(const side of sites)delete s.digits[side][id]
      }else sites.forEach((side,j)=>{s.digits[side][id]=+(values[j]+d).toFixed(2)})
    },c.kind==='pose'?(calibrated?6:10):15)
  }
  for(const id of [...(profile?['foot']:[]),...(calibrated?['ankleCuff','toeLine','heelContour','outerSlope']:[]),
    ...(calibrated&&profile?['footZ','footReach','archSlope','achilles']:[])]){
    const v=state.detail.proportions?.[id]??0
    add(proportions.find(p=>p.id===id),[v],(s,d)=>{editProportions(s.detail)[id]=+(v+d).toFixed(2)},id==='foot'?7:14)
  }
  return {params,probe:1,iterations:calibrated?6:4,refresh:calibrated?3:2,penalty:calibrated?.45:1.15,quantum:.1,
    change(x){
      const digits={...state.digits,left:{...state.digits.left},right:{...state.digits.right}}
      const s={...state,digits,detail:{...state.detail,proportions:{...state.detail.proportions}}}
      params.forEach((p,i)=>{if(x[i])p.write(s,x[i])})
      return s
    }}
}

// A sole can be on the floor while its heel or forefoot is lifted.
// Check both patches independently on each side in the posed mesh.
export function plantedPatches(anchor,positions){
  const floor=[Infinity,Infinity,Infinity,Infinity]
  for(let i=0;i<anchor.length;i+=3){
    // A midfoot below the ground can otherwise masquerade as support.
    if(anchor[i+1]<.20&&positions[i+1]<-.0001)return false
    if(anchor[i+1]>.08||anchor[i+2]>=0&&anchor[i+2]<=.10)continue
    const k=(anchor[i]<0?2:0)+(anchor[i+2]>0?1:0)
    floor[k]=Math.min(floor[k],positions[i+1])
  }
  return floor.every(y=>y<.004)
}

export async function refineFeet(ctx,state,views,progress,pose=true,calibrated=false){
  // Keep every view in the score, even when only the projected pass can
  // interpret its measurements.
  const obs=observations(calibrated?views:views.filter(axialDrawing))
  if(obs.filter(([,k])=>k<4).length<count*2)return state
  const model=s=>ctx.fitIdentity(false,s),base=model(state)
  const support=supportFeet(ctx.body,base,views)
  if(!support.planted||!plantedPatches(ctx.body.anchor,base.positions))return state
  const height=extent(base.positions)[1]
  const visibleToes=calibrated&&views.some(v=>toeCenters(v))
  const controls=parameters(state,obs.some(([,k])=>k===4),pose,calibrated,visibleToes)
  const scan=calibrated?projectedFeet(ctx.body,views,height):null
  const scores=m=>views.map(v=>v.score(m)),before=scores(base)
  const candidates=[]
  controls.valid=(_,m)=>support.valid(m)&&plantedPatches(ctx.body.anchor,m.positions)&&
    !folded(ctx.body.triangles,base.restPositions,m.restPositions,ctx.body.vertexCount)
  controls.observe=(s,m)=>{
    const gains=scores(m).map((value,i)=>value-before[i])
    const total=gains.reduce((a,b)=>a+b,0)
    if(total>0&&gains.every(v=>v>=0))candidates.push({state:s,gain:total})
  }
  await solve(controls,s=>{
    const m=model(s)
    if(scan)return {model:m,residual:scan(m)}
    const rows=footRows(ctx.body,m.positions,height)
    const residual=obs.map(([i,k,x,w])=>{
      const d=1000*(rows[i][k]-x)
      return Number.isFinite(d)?w*d*Math.sqrt(2/(1+Math.hypot(1,d/10))):0
    })
    return {model:m,residual}
  },()=>progress(calibrated?'Fitting projected ankles, insteps and toes':'Checking foot width, turnout and contact'))
  // A bind mesh with consistent normals can still have toes passing
  // through one another. Check the best results first in both poses.
  const foot=(anchor,i)=>anchor[i+1]<.20
  for(const candidate of candidates.sort((a,b)=>b.gain-a.gain)){
    const m=model(candidate.state)
    if(crossedFaces(ctx.body,m.positions,foot)||crossedFaces(ctx.body,m.restPositions,foot))continue
    return candidate.state
  }
  return state
}
