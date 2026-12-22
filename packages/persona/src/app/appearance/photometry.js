import {median,clamp} from './transfer.js'

// Fix the sample grid in the photograph. A changing contour must not
// improve the score by dropping difficult samples from the render.
function patch(image,cx,cy,r){
  const {width,height,data,x=0,y=0}=image,values=[]
  const u=Math.round(cx-x),v=Math.round(cy-y)
  if(u<r||v<r||u+r>=width||v+r>=height)return
  for(let j=v-r;j<=v+r;j++)for(let i=u-r;i<=u+r;i++){
    const k=4*(j*width+i)
    if(data[k+3]<200)continue
    values.push(.35*data[k]+.53*data[k+1]+.12*data[k+2])
  }
  if(values.length<.85*(2*r+1)**2)return
  return median(values)
}

export function lightTarget(photo,eyeA,eyeB,chin){
  const dx=eyeB[0]-eyeA[0],dy=eyeB[1]-eyeA[1],span=Math.hypot(dx,dy)
  const cx=eyeA[0]+dx/2,cy=eyeA[1]+dy/2
  const height=((chin[1]-cy)*dx-(chin[0]-cx)*dy)/span
  if(!(span>=90&&height>.7*span&&height<1.6*span))return
  const r=Math.max(2,Math.round(.023*span))
  const points=[],edges=[]
  function row(x,y,count,step,weight){
    let last
    for(let i=0;i<count;i++){
      const u=x+i*step,v=y*height/span
      const a=cx+dx*u-dy*v,b=cy+dy*u+dx*v
      const goal=patch(photo,a,b,r)
      if(!(goal>25&&goal<245)){last=undefined;continue}
      if(last!=null)edges.push([last,points.length,weight])
      last=points.length
      points.push({a,b,goal,weight})
    }
  }
  for(const sign of [-1,1]){
    const first=points.length
    for(const y of [.27,.39,.51,.63,.72,.79])row(sign*.28,y,y<.68?4:2,sign*.068,y>.45?2:1)
    if(points.length-first<14)return
  }
  row(-.22,.86,7,.073,1.5)
  row(-.12,.92,5,.06,1.5)
  row(-.26,1.07,7,.087,1)
  const score=image=>{
    let cost=0,total=0
    const errors=points.map(({a,b,goal})=>patch(image,a,b,r)-goal)
    if(!errors.every(Number.isFinite))return Infinity
    const add=(error,w)=>{cost+=w*Math.abs(error);total+=w}
    points.forEach(({weight},i)=>add(errors[i],weight))
    for(const [i,j,w] of edges)add(errors[i]-errors[j],1.5*w)
    return cost/total
  }
  return {score,count:points.length}
}

// Bounded coordinate search. Every accepted step must improve the actual
// render. Keep the two sides separate, with a small travel budget per side.
export async function searchLight(state,read,valid,progress,elevation,lightingOnly=false,rigs=[]){
  const controls=[
    ['lightAngle',0,8,-180,180],['keyElevation',elevation,6,-30,80],
    ['keyPower',100,12,0,200],['ambientPower',100,18,0,200],
    ['fillPower',100,25,0,200],['keyShadow',76,12,0,100],
  ]
  if(!lightingOnly)controls.push(
    ['skinScatter',78,12,0,100],['skinShadow',42,14,0,100],
    ['skinRoughness',52,10,0,100],['cheekCurve',0,20,-100,100,'left'],
    ['cheekCurve',0,20,-100,100,'right']
  )
  const start=await read(state)
  let best=state,end=start
  if(!Number.isFinite(start))return {state,info:{changed:0,reason:'Too little visible skin to measure lighting.'}}
  // A broad initial pass can recover the opposite key direction without
  // fitting the gradient by changing tissue or pigment.
  if(lightingOnly){
    // A local search from a strong rim-lit portrait may never find a
    // frontal key. Include each studio rig at its unmodified lamp levels.
    for(const rig of rigs){
      await progress('Comparing studio lights')
      const trial={...state,look:{...state.look,...rig}}
      const error=await read(trial)
      if(error<end-.01){best=trial;end=error}
    }
    const source=best
    for(const turn of [45,-45,90,-90]){
      await progress('Checking light direction')
      const lightAngle=((source.look.lightAngle??0)+turn+540)%360-180
      const trial={...source,look:{...source.look,lightAngle}}
      const error=await read(trial)
      if(error<end-.01){best=trial;end=error}
    }
  }
  for(const scale of (lightingOnly?[3,1,.5]:[1,.5])){
    for(const [key,initial,step,min,max,side] of controls){
      const source=best
      const value=(side?source.head.anatomy?.[side]?.[key]:source.look[key])??initial
      for(const sign of [-1,1]){
        const next=clamp(value+Math.round(scale*step)*sign,min,max)
        if(next===value)continue
        await progress(side?'Checking cheek curvature':lightingOnly?'Matching light':'Matching skin and light')
        const trial={...source}
        if(side){
          const anatomy=source.head.anatomy
          trial.head={...source.head,anatomy:{...anatomy,[side]:{...anatomy?.[side],[key]:next}}}
        }else trial.look={...source.look,[key]:next}
        const error=await read(trial)
        if(error<end-.01&&(!side||valid(trial.head))){best=trial;end=error}
      }
    }
  }
  if(start-end<Math.max(.08,.015*start))return {state,info:{changed:0,reason:lightingOnly?'No reliable improvement in lighting.':'No reliable improvement in lighting or curvature.'}}
  return {state:best,info:{changed:1,start,end,units:'weighted brightness and gradient error'}}
}
