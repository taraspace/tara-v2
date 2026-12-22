import {prepareAtlas} from '../../head/tissue/atlas/index.js'
import {browMuscles} from '../../head/brow-muscles.js'
import {browEnvelope,browStyle} from '../../portrait/brows.js'
import {projector} from '../../portrait/attachment.js'
import {step} from '../../precision/solve/step.js'
import {readFile} from '../ui.js'

const muscles=browMuscles.map(([id])=>id)
const sum=a=>a.reduce((s,x)=>s+x,0)
const length=v=>Math.hypot(...v)
const valid=p=>p&&Number.isFinite(p.x)&&Number.isFinite(p.y)&&p.confidence>=.5

// Compare motion in units of outer canthal distance. The absolute brow
// shape and the material of the fitted character are never pose targets.
function frame(detection){
  const {points,retry,photo}=detection
  const get=(l,r=l)=>points[retry?r:l]
  const a=get(33,263),b=get(263,33)
  if(!valid(a)||!valid(b)||b.x<=a.x)return
  const dx=b.x-a.x,dy=b.y-a.y,d=Math.hypot(dx,dy)
  if(d<1e-4||photo&&d*photo.height<110)return
  const center={x:(a.x+b.x)/2,y:(a.y+b.y)/2}
  const point=(l,r)=>{
    const p=get(l,r)
    if(!valid(p))return
    const x=p.x-center.x,y=p.y-center.y
    return {x:(x*dx+y*dy)/(d*d),y:(y*dx-x*dy)/(d*d),confidence:p.confidence}
  }
  if(photo?.data&&!detection.crop)point.sample=(x,y)=>{
    const u=center.x+dx*x-dy*y,v=center.y+dy*x+dx*y
    const i=Math.floor((.5+(photo.reverse?-u:u)/photo.ratio)*photo.width)
    const j=Math.floor((.5-v)*photo.height)
    if(i<0||j<0||i>=photo.width||j>=photo.height)return NaN
    const k=4*(j*photo.width+i)
    return .299*photo.data[k]+.587*photo.data[k+1]+.114*photo.data[k+2]
  }
  return point
}

// Predictions can drift toward a symmetric average during unilateral
// motion. Refine only if the local image structure tracks both ways.
// Zero-mean normalized correlation cancels affine intensity changes.
function refine(a,b,before,delta,mm){
  const x=sum(before.map(p=>p.x))/before.length,y=sum(before.map(p=>p.y))/before.length
  const patch=(src,u,v)=>{
    const pixels=[]
    for(let i=-7;i<=7;i++)for(let j=-6;j<=6;j++)
      pixels.push(src(u+.009*i,v+.009*j))
    const mean=sum(pixels)/pixels.length
    const centered=pixels.map(p=>p-mean),norm=length(centered)
    if(norm>5*Math.sqrt(pixels.length))return centered.map(p=>p/norm)
  }
  const match=(src,dst,u,v,dx,dy)=>{
    const reference=patch(src,u,v)
    if(!reference)return
    let best
    for(let i=-5;i<=5;i++)for(let j=-6;j<=6;j++){
      const p=u+dx+i*.005,q=v+dy+j*.005
      const trial=patch(dst,p,q)
      if(!trial)continue
      const corr=sum(reference.map((value,k)=>value*trial[k]))
      const score=corr-.0025*i*i-.00065*j*j
      if(!best||score>best.score)best={p,q,score}
    }
    if(best?.score>.81)return best
  }
  const f=match(a,b,x,y,delta[0]/mm,delta[1]/mm)
  if(!f)return
  const r=match(b,a,f.p,f.q,-delta[0]/mm,-delta[1]/mm)
  if(!r||Math.hypot(r.p-x,r.q-y)>.008)return
  const gain=Math.min(1,(Math.min(f.score,r.score)-.81)/.09)
  delta[0]+=gain*((f.p-x)*mm-delta[0])
  delta[1]+=gain*((f.q-y)*mm-delta[1])
}
function paired(landmarks,neutral,target,rig,anchor){
  const a=frame(neutral),b=frame(target)
  if(!a||!b)return 'Use two sharp front views with both eyes visible.'
  // A similarity transform cannot remove yaw, pitch or changes in lens.
  // Reject a moving nose / inner-eye frame before fitting soft tissue.
  for(const pair of [[133,362],[362,133],[1],[2]]){
    const p=a(...pair),q=b(...pair)
    if(!p||!q||pair.length===1&&Math.max(Math.abs(p.x),Math.abs(q.x))>.1||
      Math.hypot(q.x-p.x,q.y-p.y)>.035)
      return 'Use the same frontal head pose and camera for both photos.'
  }
  const i=3896*3,j=rig.mirrorVertex(3896)*3
  const mm=1000*Math.hypot(anchor[i]-anchor[j],anchor[i+1]-anchor[j+1])
  function mark(id,...pairs){
    const before=pairs.map(pair=>a(...pair)),after=pairs.map(pair=>b(...pair))
    if(!before.every(valid)||!after.every(valid))return
    const delta=['x','y'].map(k=>mm*sum(after.map((q,n)=>q[k]-before[n][k]))/pairs.length)
    if(length(delta)>12)return
    if(a.sample&&b.sample&&id!==16044)refine(a.sample,b.sample,before,delta,mm)
    const x=(anchor[i]+anchor[j])*.5+mm*.001*sum(before.map(p=>p.x))/pairs.length
    landmarks.push({id,x,delta,confidence:Math.min(...before.concat(after).map(p=>p.confidence))})
  }
  // Average upper and lower contour tracks. Their separation can change
  // even when their midpoint is stationary.
  for(const [id,ul,ur,ll,lr] of [[5117,336,107,285,55],[5123,296,66,295,65],
    [5120,334,105,282,52],[10023,293,63,283,53],[5118,300,70,276,46]]){
    mark(id,[ul,ur],[ll,lr])
    mark(rig.mirrorVertex(id),[ur,ul],[lr,ll])
  }
  if(landmarks.length<5||[1,-1].some(s=>landmarks.filter(p=>s*p.x>0).length<2))
    return 'Both brows need reliable landmarks.'
  mark(16044,[9])
}

// A moving image patch follows the fitted follicles, which may sit well
// below a generic brow-ridge marker. Bind once on the neutral surface and
// keep exactly that triangle correspondence throughout the pose search.
function bindBrowTracks(ctx,state,base,rows){
  const mix=Math.max(0,Math.min(1,.5-.25*(ctx.model?.values?.[28]??1.7)))
  const style=browStyle(state.look,mix,state.head.anatomy)
  const edges=browEnvelope(style,Array.from({length:21},(_,k)=>.05+.045*k))
  const centers=new Float32Array(edges.length/2)
  for(let i=0;i<centers.length;i+=3)for(let k=0;k<3;k++)
    centers[i+k]=(edges[2*i+k]+edges[2*i+3+k])*.5
  const project=projector(ctx.body,false,true)(centers)
  const start=centers.slice()
  project(start,{anchor:base})
  for(const row of rows){
    if(row.id===16044)continue
    let nearest=.015
    for(let i=0;i<start.length;i+=3){
      const distance=Math.abs(start[i]-row.x)
      if(distance<nearest&&start[i+2]>.04){row.track=i;nearest=distance}
    }
  }
  return anchor=>{
    project(centers,{anchor})
    return (row,k)=>row.track==null?anchor[3*row.id+k]-base[3*row.id+k]:
      centers[row.track+k]-start[row.track+k]
  }
}

// Inverse quasistatic pose from sparse surface motion. The box-constrained
// Gauss-Newton step is accepted only after re-evaluating the full forward
// model. Huber weights apply to whole markers, not individual components.
export async function fitBrowMotion(ctx,state,input={},progress=async()=>{}){
  const skip=reason=>({state,info:{changed:0,reason}})
  const {neutral,target,observations}=input
  const calibrated=Array.isArray(observations)
  if(!calibrated&&(!neutral?.points||!target?.points))
    return skip('Provide neutral and expressive front views of the same person.')
  const rig=ctx.body?.head
  if(!rig||!state.head)return skip('Load an editable face first.')
  const expression=state.head.expression
  const original=typeof expression==='string'?rig.expressionPresets[expression]?.values:expression
  if(Object.entries(original||{}).some(([k,v])=>k.startsWith('brow')&&v)||
    Object.entries(state.head.rawExpression||{}).some(([k,v])=>/^(CTRL_expressions\.)?brow/.test(k)&&v))
    return skip('Clear existing joint-based brow controls before fitting muscle motion.')
  const other={...original}
  for(const id of muscles)delete other[id]
  await prepareAtlas()
  const head={...state.head,tissue:true,expression:other}
  const rest={positions:ctx.body.anchor}
  const pose=h=>rig.apply(rest,h).head.anchor
  const base=pose(head).slice()
  const rows=[]
  if(calibrated){
    const used=new Set()
    for(const {id,delta,confidence=1} of observations){
      if(!Number.isInteger(id)||id<0||3*id>=base.length||used.has(id)||
        !Array.isArray(delta)||![2,3].includes(delta.length)||!delta.every(Number.isFinite)||
        length(delta)>15||!(confidence>0&&confidence<=1&&Number.isFinite(confidence)))continue
      rows.push({id,delta,confidence})
      used.add(id)
    }
    if(rows.filter(r=>r.confidence>=.5).length<5)return skip('Provide at least five reliable surface landmarks.')
  }else{
    const error=paired(rows,neutral,target,rig,base)
    if(error)return skip(error)
  }
  const noise=calibrated ? .08 : .7
  const evidence=rows.filter(r=>r.confidence>=.5&&length(r.delta)>noise)
  if(evidence.length<2)
    return skip('No clear change in brow expression.')
  const bound=!calibrated&&neutral.photo?.data&&target.photo?.data&&ctx.body.triangles
    ?bindBrowTracks(ctx,state,base,rows):null
  // On two photographs antagonist pairs can reproduce detector jitter.
  // Shift the quadratic prior for a sparse cost λ(x²+2x) on x>=0.
  const shift=calibrated ? 0 : 1
  const bounds=muscles.map(id=>{
    const side=id.endsWith('L')?1:-1
    // Do not recruit the quiet side just to cancel tiny tracking errors.
    // The shared procerus can still transmit motion across the midline.
    const free=calibrated||id==='procerus'||evidence.filter(r=>r.id!==16044&&r.x*side>0).length>=2
    return {lo:shift,hi:shift+Number(free)}
  })
  const penalty=calibrated ? .01 : .18
  const huber=calibrated ? .8 : 1.4
  const evaluate=x=>{
    const activation={...other}
    muscles.forEach((id,i)=>{if(x[i])activation[id]=x[i]})
    const candidate={...head,expression:activation}
    const a=pose(candidate),errors=[],weights=[]
    let cost=penalty*sum(x.map(v=>v*(v+2*shift))),squared=0,total=0
    const displacement=bound?bound(a):(row,k)=>a[3*row.id+k]-base[3*row.id+k]
    for(const row of rows){
      const w=row.confidence
      const residual=row.delta.map((v,k)=>1000*displacement(row,k)-v)
      const d=length(residual)
      const weight=Math.sqrt(w*(d>huber?huber/d:1))
      for(const r of residual){errors.push(r);weights.push(weight)}
      cost+=w*(d>huber?huber*(2*d-huber):d*d)
      squared+=w*d*d
      total+=w
    }
    return {head:candidate,errors,weights,cost,rms:Math.sqrt(squared/total)}
  }
  let x=muscles.map(()=>0),best=evaluate(x)
  const initial=best
  for(let pass=0;pass<5;pass++){
    const cols=[]
    for(let i=0;i<x.length;i++){
      if(i%4===0)await progress('Fitting brow motion · Pass '+(pass+1))
      if(bounds[i].hi===bounds[i].lo){
        cols.push(new Float64Array(best.errors.length))
        continue
      }
      // Fibre stiffness and shortening both depend on activation. Use a
      // wider one-sided probe near zero to see initially slack fibres.
      const trial=x.slice(),h=x[i]<.15 ? .25 : x[i]>.95 ? -.05 : .05
      trial[i]+=h
      const {errors}=evaluate(trial)
      cols.push(errors.map((r,k)=>best.weights[k]*(r-best.errors[k])/h))
    }
    const dx=step(cols,best.errors.map((r,k)=>-r*best.weights[k]),x.map(v=>v+shift),bounds,penalty)
    if(length(dx)<.005)break
    let improved=false
    for(const scale of [1,.5,.25]){
      const y=x.map((v,i)=>Math.round((v+scale*dx[i])*1000)/1000)
      const result=evaluate(y)
      if(result.cost<best.cost-1e-5){
        x=y;best=result;improved=true;break
      }
    }
    if(!improved)break
  }
  if(!(best.rms<initial.rms*.85&&best.cost<initial.cost*.8))
    return skip('The observed movement could not be explained reliably by the brow muscles.')
  const changed=muscles.filter((id,i)=>(original?.[id]??0)!==x[i]).length+Number(state.head.tissue!==true)
  if(!changed)return skip('The fitted brow motion is already active.')
  return {state:{...state,head:best.head},info:{changed,samples:rows.length,
    start:initial.rms,end:best.rms,units:'mm',source:calibrated?'markers':'paired landmarks'}}
}

// Keep the expression photo transient. Only activation values enter undo,
// project files or export, and only after an explicit file selection.
export async function pickBrowMotion(ctx){
  const original=ctx.s,item=original.attachments?.faceReferenceFront
  if(!item?.id)return ctx.notify('Add a neutral Front face reference first.')
  if(ctx.loading)return
  const file=await readFile('image/png,image/jpeg,image/webp')
  if(!file||original!==ctx.s||ctx.s.attachments.faceReferenceFront!==item)return
  if(file.size>32e6)return ctx.notify('Choose a reference smaller than 32 MB.',true)
  const fit=await ctx.task('Reading expression photos…',async()=>{
    let cancelled=false
    const cancel=e=>{if(e.key==='Escape')cancelled=true}
    const progress=async label=>{
      ctx.dom.busy.textContent=label+' · Esc to cancel'
      await new Promise(resolve=>setTimeout(resolve,16))
      if(cancelled||ctx.s!==original)throw new DOMException('Cancelled','AbortError')
    }
    window.addEventListener('keydown',cancel,true)
    try{
      const [{getAsset},{detect}]=await Promise.all([import('../storage.js'),import('./detect.js')])
      const measure=async blob=>{
        const image=new Image()
        image.src=URL.createObjectURL(blob)
        try{
          await image.decode()
          if(image.naturalWidth*image.naturalHeight>48e6)throw Error('Use a photo up to 48 megapixels.')
          const data=await detect(image,true,item.flip)
          if(data.error)throw Error(data.error)
          return data
        }finally{URL.revokeObjectURL(image.src)}
      }
      const neutral=await measure(new Blob([await getAsset(item.id)]))
      await progress('Tracking changed landmarks')
      const target=await measure(file)
      const result=await fitBrowMotion(ctx,ctx.snapshot(),{neutral,target},progress)
      await progress('Checking brow motion')
      return result
    }catch(e){
      if(e.name==='AbortError')return {cancelled:true}
      throw e
    }finally{window.removeEventListener('keydown',cancel,true)}
  })
  if(!fit||ctx.s!==original)return
  if(fit.cancelled)return ctx.notify('Brow motion fit cancelled.')
  if(!fit.info.changed)return ctx.notify(fit.info.reason)
  ctx.edit(s=>{s.head=fit.state.head},'commit',{panel:true})
  if(ctx.s===original&&ctx.s.head===fit.state.head)ctx.notify('Fitted brow motion · Undo to restore')
  return fit.info
}
