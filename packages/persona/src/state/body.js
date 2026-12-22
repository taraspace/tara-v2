// A saved body stores both GUI coordinates and an
// evaluated snapshot. The latter is authoritative for external posed scans.
import {Matrix3,Matrix4,Quaternion} from 'three'
import {captureState,residuals,reconstruct,withoutResidual,savedTargets} from '../presets/epic.js'
import {faceSettings} from '../head/catalog.js'
import {readBodyState,writeBodyState,bones} from './binary.js'
import {originalBytes,originalName,fingerprint} from './source.js'

const cm=a=>Float32Array.from(a,x=>x*100)
const near=(a,b,t)=>a?.length===b?.length&&a.every((x,i)=>Math.abs(x-b[i])<=t)
const closePins=(a,b)=>Object.keys(a).length===Object.keys(b).length&&Object.keys(a).every(k=>Math.abs(a[k]-b[k])<=1e-6)
function linear(rotations){
  const out=new Float32Array(bones*9)
  const mat=new Matrix3(),q=new Quaternion(),r=new Matrix4()
  for(let i=0;i<bones;i++){
    q.fromArray(rotations,i*4).normalize()
    mat.setFromMatrix4(r.makeRotationFromQuaternion(q)).toArray(out,9*i)
  }
  return out
}
function rotations(b,axes){
  const out=new Float32Array(bones*4),mat=new Matrix3(),r=new Matrix4()
  const basis=new Quaternion(),q=new Quaternion()
  for(let i=0;i<bones;i++){
    mat.fromArray(axes,i*9)
    if(Math.abs(mat.determinant()-1)>.01)throw Error('Unsupported bind transform at joint '+i+'.')
    q.setFromRotationMatrix(r.setFromMatrix3(mat)).normalize()
    if(q.dot(basis.fromArray(b.jointRotation,i*4))<0)q.set(-q.x,-q.y,-q.z,-q.w)
    q.toArray(out,i*4)
  }
  return out
}
function endpoints(b,raw,s){
  const initial={positions:s.positions,restJoints:s.joints.map(v=>v*.01)}
  if(s.delta===1)return {unit:initial,zero:()=>withoutResidual(b,raw,s)}
  const max=reconstruct(b,raw,s),min=withoutResidual(b,raw,s)
  const unit={positions:s.positions.slice(),restJoints:initial.restJoints.slice()}
  // Keep non-PCA residuals (root, seam, body/face coupling) at both ends.
  for(let i=0;i<unit.positions.length;i++){
    const d=max.positions[i]-min.restPositions[i]*100
    unit.positions[i]+=(1-s.delta)*d
    min.restPositions[i]=(s.positions[i]-s.delta*d)*.01
  }
  for(let i=0;i<unit.restJoints.length;i++){
    const d=max.restJoints[i]-min.restJoints[i]
    unit.restJoints[i]+=(1-s.delta)*d
    min.restJoints[i]=initial.restJoints[i]-s.delta*d
  }
  return {unit,zero:()=>min}
}
export async function importCreatorBody(b,bytes,metadata={}){
  const s=readBodyState(bytes),hash=await fingerprint(bytes)
  if(metadata.id&&metadata.id!==hash)throw Error('Body file digest mismatch.')
  if(s.delta>1)throw Error('Body delta exceeds the supported range.')
  const source=originalName(hash,'body')
  const faceId=source?'ue:'+source:'neutral',head=faceSettings(faceId)
  const name=source||metadata.name?.replace(/\.[^.]+$/,'')||'Imported body'
  const raw=b.native.archiveRaw(s.gui.subarray(0,444))
  const {unit,zero}=endpoints(b,raw,s)
  const data={...unit,raw,restRotations:rotations(b,s.axes),zeroDelta:zero}
  const entry={id:'state:'+hash,name,kind:s.type===18?'archive':'fixed',faceId,head,scale:s.scale,floor:s.floor}
  const file=captureState(b,entry,data)
  const targets=Object.fromEntries(s.targets)
  file.savedTargets=savedTargets(b,{targets,scale:s.scale})
  file.creatorState={delta:s.delta,type:s.type,posed:s.evaluatePose,gui:s.gui}
  return file
}
export function encodeBody(b,m,{scale=1,targets={},delta=1,unit=null,zero=null,type=18}={}){
  const gui=new Float32Array(580)
  gui.set(b.native.archiveGui(m.raw))
  // Respect the small rounding in the actual GUI → raw pass when solving
  // offsets. Repeating this conversion on open must not add another fit.
  const raw=b.native.archiveRaw(gui.subarray(0,444))
  const offset=frame=>residuals(b,{restPositions:frame.restPositions,restJoints:frame.restJoints,raw,scale})
  let {v,j,seam,floor}=offset(m)
  if(unit&&zero){
    const full=offset(unit),base=offset(zero)
    seam=base.v
    // Head calibration is nonlinear. Use the authored point on the
    // curve, reserving the full endpoint for the zero-strength case.
    v=delta>0?v.map((x,i)=>(x-seam[i])/delta):full.v.map((x,i)=>x-seam[i])
    if(delta>0)j=j.map(x=>x/delta)
    else if(j.every((x,k)=>k<3||Math.abs(x)<.0002||b.dependent.some(([key])=>key===Math.floor(k/3))))j=full.j
    else{
      // A new joint sculpt at zero strength has no representation in
      // the single global delta. Freeze the edited snapshot instead.
      ;({v,j,seam}=offset(m))
      delta=1
    }
  }else delta=1
  const pins=Object.entries(targets).map(([i,value])=>{
    const c=b.contours[i]
    if(!c)throw Error('Unknown body constraint.')
    return [c.name,c.type==='Semantic'?value:value/scale]
  })
  return {version:15,gui,targets:pins,v,j,seam,positions:cm(m.restPositions),joints:cm(m.restJoints),
    axes:linear(m.restRotations),delta,floor,locks:[],faceBlend:1,faceState:null,scale,evaluatePose:false,type}
}
export function bodySnapshot(m){
  return {raw:Float32Array.from(m.raw),restPositions:m.restPositions.slice(),restJoints:m.restJoints.slice(),restRotations:m.restRotations.slice()}
}
export async function exportCreatorBody(b,s,file,fit,source){
  const original=file?.kind==='preset'||!!file?.creatorState
  if(original&&s.bodyDelta===(file.creatorState?.delta??1)&&closePins(s.targets,file.savedTargets)){
    const m=fit({...s,head:file.baselineHead??faceSettings(file.faceId)})
    if(near(m.raw,file.raw,1e-6)&&near(m.restPositions,file.restPositions,2e-7)&&near(m.restJoints,file.restJoints,2e-7)){
      const bytes=source||await originalBytes(file.id,'body')
      if(bytes)return new Uint8Array(bytes)
    }else if(file.creatorState&&source&&near(m.raw,file.raw,1e-6)){
      const input=readBodyState(source)
      if(near(cm(m.restPositions),input.positions,.00003)&&near(cm(m.restJoints),input.joints,.00003))return new Uint8Array(source)
    }
  }
  // Body and face are independent records. Use the same neutral anchor
  // when baking the body and when initializing an imported snapshot.
  const state={...s,head:faceSettings()}
  const frame=bodySnapshot(fit(state))
  const opts={scale:file?.scale||1,targets:s.targets,delta:s.bodyDelta??1,type:s.parametric?18:file?.creatorState?.type??18}
  if(file&&!file.exactFit&&opts.delta!==1){
    opts.zero=bodySnapshot(fit({...state,bodyDelta:0}))
    opts.unit=bodySnapshot(fit({...state,bodyDelta:1}))
  }
  return writeBodyState(encodeBody(b,frame,opts))
}
