import {Vector3} from 'three'
import {createPortraitSampler,evaluatePortrait} from '../app/auto-align/portrait-sampler.js'
import {cameraForReference} from '../app/reference-camera.js'
import {cameraDefaults} from '../app/reference-data.js'

const width=640,height=396,ratio=width/height
const degrees=180/Math.PI
// Reframe the actual posed head rather than assuming the character has
// the template's stature, neck or mouth width. Leave the saved view alone.
export function mouthFrame(ctx,model,view,trace,profile){
  // The fit uses a YXZ rotation. The reference camera uses elevation
  // above the horizon, so positive elevation reverses the X rotation.
  const camera={...cameraDefaults,pivot:0,yaw:(view.yaw||0)*degrees+(profile?42:0),pitch:-(view.pitch||0)*degrees}
  const pivot=new Vector3().fromArray(model.joints,ctx.body.jointNames.indexOf('head')*3)
  pivot.y+=.052;pivot.z+=.024
  const lens=cameraForReference()('Front',camera,1000,1000,1000,500,500)
  const position=id=>new Vector3().fromArray(model.positions,id*3).sub(pivot).project(lens).multiplyScalar(.5)
  const a=position(12074),b=position(6135)
  const [x,y]=trace.upper[0],[r,s]=trace.upper.at(-1)
  const scale=Math.max(.018,Math.hypot(b.x-a.x,b.y-a.y)/(.77*ratio))
  const theta=profile?0:Math.atan2(s-y,r-x)+Math.atan2(b.y-a.y,b.x-a.x)
  return {camera,height:scale,x:(a.x+b.x)/2,y:(a.y+b.y)/2,rotation:-theta*degrees}
}
function previewState(base){
  const attachments={...base.attachments,faceReferenceFront:{height:.1}}
  for(const key of ['outer','bottom','head','groom'])delete attachments[key]
  const s={...base,pose:'a',angles:{},translations:{},poseOffsets:null,
    attachments,look:{...base.look,shade:'studio',hair:'none',showHair:false,clothing:false}}
  delete s.look.groom
  return s
}
export function measureLipPose(ctx,base,head){
  return evaluatePortrait(ctx,{...previewState(base),head}).positions
}
export async function createLipPreview(ctx,base){
  const s=previewState(base)
  const sampler=await createPortraitSampler(ctx,s,{photo:{width,height,ratio}})
  return {dispose:sampler.dispose,async render(head,look,trace,view={},mode='fit'){
    const state={...s,head,look:{...s.look,...look}}
    if(mode==='light')state.look.lightAngle=(state.look.lightAngle||0)+75
    if(mode==='smile')state.head={...head,expression:{smile:.7},rawExpression:{}}
    const model=evaluatePortrait(ctx,state)
    state.attachments={faceReferenceFront:mouthFrame(ctx,model,view,trace,mode==='side')}
    const pixels=await sampler.render(state,{model,hideHair:true})
    return new ImageData(pixels.data,width,height)
  }}
}

// Compare interior patches of each band in registered screen space.
// Avoid the opening, the outline, the darkest shadows and specular outliers.
export function bandColors(photo,trace,rendered=false){
  const [x,y]=trace.upper[0],[r,s]=trace.upper.at(-1)
  const scale=rendered ? .77*photo.width/Math.hypot(r-x,s-y) : 1
  function sample([u,v]){
    const i=Math.round(rendered?photo.width/2+(u-(x+r)/2)*scale:u)
    const j=Math.round(rendered?photo.height/2+(v-(y+s)/2)*scale:v)
    if(i<0||j<0||i>=photo.width||j>=photo.height)return
    const k=4*(j*photo.width+i),p=photo.data
    if(p[k+3]>200&&p[k]>25&&p[k+1]<238)return [p[k],p[k+1],p[k+2]]
  }
  return [['upper','innerUpper'],['innerLower','lower']].map(([a,b])=>{
    const rows=[]
    for(let i=1;i<trace[a].length-1;i++){
      const l=trace[a][i],h=trace[b][i]
      if(!h||Math.abs(l[1]-h[1])<2)continue
      for(const t of [.32,.44,.56,.68]){
        const pixel=sample(l.map((v,k)=>v+(h[k]-v)*t))
        if(pixel)rows.push(pixel)
      }
    }
    if(rows.length<8)return null
    return [0,1,2].map(k=>rows.map(p=>p[k]).sort((u,v)=>u-v)[rows.length>>1])
  })
}
export async function refineLipColors(preview,head,look,trace,view,photo,signal){
  const goal=bandColors(photo,trace)
  let trial=look,best
  for(let pass=0;pass<3;pass++){
    signal.throwIfAborted()
    const pixels=await preview.render(head,trial,trace,view)
    const rgb=bandColors(pixels,trace,true)
    if([...goal,...rgb].includes(null))return best||{look,pixels}
    const errors=rgb.map((row,i)=>row.map((v,c)=>goal[i][c]-v))
    const score=errors.flat().reduce((sum,d)=>sum+Math.abs(d),0)/6
    if(best&&best.score<=score)break
    best={score,pixels,look:trial}
    if(score<4)break
    trial={...trial}
    for(const [i,key] of ['lipColor','lipLowerColor'].entries()){
      const color=trial[key]
      if(!color)continue
      trial[key]='#'+errors[i].map((e,k)=>{
        const old=parseInt(color.slice(1+2*k,3+2*k),16)
        return Math.round(Math.max(0,Math.min(255,old+Math.max(-24,Math.min(24,e))))).toString(16).padStart(2,'0')
      }).join('')
    }
  }
  return best
}
