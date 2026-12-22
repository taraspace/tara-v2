import {Matrix4} from 'three'
import {cameraForReference} from '../reference-camera.js'
import {cameraDefaults} from '../reference-data.js'
import {standardLens} from '../../studio/optics.js'
import {extent} from '../../math/mesh.js'
import {silhouette} from './silhouette.js'

// Return the same metre coordinates used by the reference board. The
// pivot, lens shift, film gate and saved crop all belong to the camera.
export function drawingProjection(angle,camera,offset){
  if(!camera){
    const side=angle==='Side',sign=angle==='Back'?-1:1
    return (p,i,result={})=>{
      result.x=side?-p[3*i+2]-offset.z:sign*(p[3*i]+offset.x)
      result.y=p[3*i+1]+offset.y
      return result
    }
  }
  const lens=cameraForReference()(angle,camera,1000,1000,1000,500,500)
  const a=new Matrix4().multiplyMatrices(lens.projectionMatrix,lens.matrixWorldInverse).elements
  return (p,i,result={})=>{
    const x=p[3*i]+offset.x,y=p[3*i+1]+offset.y,z=p[3*i+2]+offset.z
    const scale=.5/(a[3]*x+a[7]*y+a[11]*z+a[15])
    result.x=(a[0]*x+a[4]*y+a[8]*z+a[12])*scale
    result.y=(a[1]*x+a[5]*y+a[9]*z+a[13])*scale
    return result
  }
}

// Fit the camera after a first pass on the shared shape. A modest downward
// pitch and perspective separate two planted feet in a side drawing and
// hide the far toes behind the heels in a rear drawing. Do not correct
// those view-dependent differences by changing the foot anatomy.
async function lensFit(view,positions,triangles,height,existing,progress){
  const {angle,mask,placement,offset}=view
  const frame=placement.height*mask.ratio,pivot=height/2
  if(frame<.05||frame>100||pivot<.2||pivot>5)return
  // Crown, upper body, legs and feet are scored separately. Anchor the
  // bands to the drawing in image space, never to the candidate camera.
  const cuts=[.845,.495,.076].map(t=>1-(t*height+offset.y-placement.y)/placement.height)
  if(cuts[0]<=0||cuts[2]>=1)return
  const score=silhouette(mask,triangles,{height:Math.min(1024,mask.h),cuts})
  if(!score)return
  const xy=new Float32Array(positions.length/3*2),pt={}
  function measure(camera){
    const project=drawingProjection(angle,camera,offset)
    for(let i=0;i<xy.length;i+=2){
      const p=project(positions,i/2,pt)
      xy[i]=p.x;xy[i+1]=p.y
    }
    const regions=[]
    const full=score(xy,placement,regions)
    return {full,regions}
  }
  const base=measure(existing??null)
  if(base.full<.78||base.full>=.999||base.regions.some(x=>!(x>.45)))return
  const seen=new Map()
  let best
  // Parameterize distance by the ratio between half-height and distance.
  // Clamp perspective and limit changes in screen framing independently.
  function lens(params){
    const [ratio,pitch,yaw,x,y,size]=params
    if(ratio<0||ratio>.21||Math.abs(pitch)>10||Math.abs(yaw)>4||
      Math.max(Math.abs(x),Math.abs(y))>.012||Math.abs(size)>2)return
    const focal=ratio?Math.round(10*pivot*standardLens.defaults[3]*(1+size*.01)/(frame*ratio))/10:cameraDefaults.focal
    if(focal<35||focal>250)return
    return {...cameraDefaults,ortho:!ratio,pivot,frame,focal,pitch:+pitch.toFixed(2),yaw:+yaw.toFixed(2),
      x:+(x*height).toFixed(6),y:+(y*height).toFixed(6),size:+(100+size).toFixed(3),animeFit:true}
  }
  function trial(params){
    const camera=lens(params)
    if(!camera)return
    const key=JSON.stringify(camera)
    if(seen.has(key))return seen.get(key)
    const {full,regions}=measure(camera)
    const losses=regions.map((r,i)=>Math.max(0,base.regions[i]-r))
    // Score the full silhouette first, with extra weight on the smaller
    // foot band. Allow the search to cross a poor configuration, but
    // never return one that trades a poorer body for better-looking feet.
    const rank=full+.08*regions[3]-180*losses.reduce((s,d)=>s+d*d,0)
    const result={params,camera,rank,loss:Math.max(...losses)}
    seen.set(key,result)
    if(full>base.full+.001&&result.loss<=.002&&(!best||rank>best.rank))best=result
    return result
  }
  // Near a solution, favor local steps that restore the worst region.
  let constrain=false
  function better(a,b){
    const merit=t=>t.rank-(constrain?6*Math.max(0,t.loss-.00185):0)
    return b&&(!a||merit(b)>merit(a))?b:a
  }
  let current=trial([0,0,0,0,0,0])
  if(existing?.animeFit){
    const {ortho,focal,pitch,yaw,x,y,size}=existing
    const ratio=ortho?0:pivot*standardLens.defaults[3]*size/(frame*100*focal)
    // Include the previous lens in the final comparison. Keep the
    // search deterministic when rerunning on an unchanged mesh.
    trial([ratio,pitch,yaw,x/height,y/height,size-100])
  }
  const update=()=>progress('Checking '+angle.toLowerCase()+' camera and foot projection')
  // An oblique camera changes the projected height. Seed each lens by
  // matching the crown and floor, then refine on the entire silhouette.
  const top=placement.y+(1-mask.top/mask.h)*placement.height
  const bottom=placement.y+(1-mask.bottom/mask.h)*placement.height
  for(const ratio of [0,.06,.10,.14,.18]){
    await update()
    for(const pitch of [-4,0,2,4,6,8]){
      const seed=lens([ratio,pitch,0,0,0,0])
      if(!seed)continue
      // A rear drawing may stop at the heels. Also try compensating
      // for foreshortening along the vertical axis of the body, without
      // assuming that the lowest visible point is a toe.
      let heel
      if(angle==='Back'){
        const rad=pitch*Math.PI/180
        heel=[ratio,pitch,0,0,-ratio*Math.sin(rad)/3,(1-Math.cos(rad))*50]
        current=better(current,trial(heel))
      }
      const project=drawingProjection(angle,seed,offset)
      let lo=Infinity,hi=-Infinity
      for(let i=0;i<positions.length/3;i++){
        const {y}=project(positions,i,pt)
        lo=Math.min(lo,y);hi=Math.max(hi,y)
      }
      const scale=(top-bottom)/(hi-lo)
      const shift=top-pivot-scale*(hi-pivot)
      const sole=[ratio,pitch,0,0,shift/height,100*(scale-1)]
      current=better(current,trial(sole))
      // A foot can be partly concealed. Bracket the observed contact
      // point between heel and sole instead of committing to either end.
      if(heel)for(const t of [.5,.75]){
        current=better(current,trial(heel.map((v,i)=>v+(sole[i]-v)*t)))
      }
    }
  }
  // Deterministic bounded coordinate search. Measure a real triangle
  // silhouette at each trial, including self-occlusion of the far foot.
  for(const step of [1,.6,.35,.2,.12,.07,.04,.02]){
    if(step<=.2)constrain=true
    await update()
    for(const [axis,unit] of [[3,.002],[4,.002],[5,.45],[2,1],[1,1.8],[0,.035]]){
      const p=current.params
      for(const sign of [-1,1]){
        const next=p.slice()
        next[axis]+=sign*unit*step
        current=better(current,trial(next))
      }
    }
  }
  return best?.camera
}

export async function refineDrawingCameras(ctx,state,views,progress,visible){
  const cameras=new Map()
  const candidates=views.filter(v=>{
    const camera=state.attachments?.[v.key]?.camera
    return v.mask&&(v.angle==='Back'||v.angle==='Side')&&(!camera||camera.animeFit===true)
  })
  if(!candidates.length)return cameras
  const model=ctx.fitIdentity(false,state)
  const {positions}=visible?visible(model):model
  const height=extent(positions)[1]
  for(const v of candidates){
    const camera=await lensFit(v,positions,visible?.triangles??ctx.body.triangles,height,state.attachments?.[v.key]?.camera,progress)
    if(camera)cameras.set(v.key,camera)
  }
  return cameras
}
