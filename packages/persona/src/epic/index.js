import {shapeContour} from './contour.js'
import {shapeProportions} from './proportions.js'
import {displacement,poseTorso,shapeTorso} from './torso.js'
import {updateHelpers} from './bind.js'
import {fitSections} from '../survey/sections.js'
import {applySurveyCorrection} from "../survey/correct.js"
import {createExtremities} from '../extremities/index.js'
import {footResidualRevision} from '../extremities/foot-residual.js'
import {controlsFor} from '../extremities/controls.js'
import {createRanges,bodyGroups} from './ranges.js'
import {identityMixer} from './blend.js'
import {readEpic} from './archive.js'
import {shinGain} from './shin.js'
import {createSculptor} from './sculpt.js'
import {createShape} from './shape.js'
import {createPoser,loadPoseSkin,createBindCleanup} from '../posing/index.js'
import {normals} from '../math/mesh.js'

import {asianPreset} from '../survey/asian.js'
import {designInputs} from './design.js'
export const presets=Object.freeze(designInputs({asian:asianPreset}))
export {referenceAngles} from './stance.js'
import {stanceSolver} from './stance.js'
import {templates} from '../posing/templates.js'

// Identity vectors are often retained and mutated by the editor. Compare
// against a private snapshot instead of serializing hundreds of numbers on
// every drag sample. Snapshots are reused when their dimensions stay fixed.
function sameVector(a,b){
  if(a==null||b==null)return a==null&&b==null
  if(a.length!==b.length||Array.isArray(a)!==Array.isArray(b))return false
  for(let i=0;i<a.length;i++)if(a[i]!==b[i]&&!(Number.isNaN(a[i])&&Number.isNaN(b[i])))return false
  return true
}
function snapshotVector(previous,value){
  if(value==null)return null
  if(!previous||previous.length!==value.length||previous.constructor!==value.constructor)return value.slice()
  for(let i=0;i<value.length;i++)previous[i]=value[i]
  return previous
}

export const poses={study:'Studio',relaxed:'Relaxed',a:'A-pose',t:'T-pose',contrapposto:'Contrapposto',stride:'Stride',squat:'Squat',reach:'Reach',
  ...Object.fromEntries(Object.entries(templates).map(([id,v])=>[id,v.label]))}
export const groups=bodyGroups
export async function loadEpic(options={}){
  const [data,poseSkin]=await Promise.all([
    readEpic({...options,onProgress:f=>options.onProgress?.(f*.8)}),
    options.poseSkin || (!options.bytes?loadPoseSkin():null)
  ])
  data.poseSkin=poseSkin
  const fitter=createShape(data),pose=stanceSolver(data,createPoser(data)),refine=createSculptor(data),clean=createBindCleanup(data)
  const {ranges,controls,rangeTable}=createRanges(data,fitter)
  const digits=createExtremities(data)
  const solve=identityMixer(data,fitter,presets)
  const normal=new Float32Array(data.base.length)
  // This skeleton is only a temporary input to updateHelpers. Dependent
  // joints are copied back into the cached anatomy before the call returns.
  const helperJoints=new Float32Array(data.jointNames.length*3)
  let key='',rest,head,loadingHead,fitKey='',base,anatomyKey='',anatomy,digitKey,digitRest,contourKey,contourRest,memoKey='',memo
  let fitRevision=0,anatomyRevision=0,digitRevision=0,contourRevision=0
  let native,loadingNative
  async function enableReference(){
    if(native)return native
    loadingNative??=import('./native.js').then(mod=>mod.createNativeBody(data,{shape:fitter,rangeFor:ranges})).then(mod=>{
      native=mod;key=fitKey=anatomyKey=digitKey=contourKey='';return mod
    }).catch(err=>{loadingNative=null;throw err})
    return loadingNative
  }
  async function enableHead(config={}){
    if(head)return head
    loadingHead??=import('../head/index.js').then(mod=>mod.loadHead(data,config)).then(h=>{
      head=h;key='';return h
    }).catch(err=>{loadingHead=null;throw err})
    return loadingHead
  }
  // Blending only needs the neutral fields of a Studio design. In particular
  // don't pose a donor into the live editor's reusable skin and vertex arrays.
  function designRest(source,sourceRaw){
    return solve({},{source,sourceRaw,reference:true,native})
  }
  function evaluate(values,poseId='relaxed',options={}){
    performance.mark('humanoit-evaluate-start')
    try{return evaluateFrame(values,poseId,options)}
    finally{
      performance.mark('humanoit-evaluate-end')
      performance.measure('humanoit-evaluate','humanoit-evaluate-start','humanoit-evaluate-end')
    }
  }
  function evaluateFrame(values,poseId='relaxed',options={}){
    const {reference=false}=options
    const preview=options.measurementPreview
    const blend=options.blend
    // Keep the large identity vectors out of JSON keys. The private snapshots
    // retain the old value-based cache behaviour even when a caller mutates a
    // vector in place; revisions are only consumed by downstream caches.
    const blendKey=blend?.raw==null?blend:{...blend,raw:undefined}
    const identity=JSON.stringify([values,reference,options.source,blendKey,options.creatorFit===true])
    const previous=fitKey
    if(!previous||previous.key!==identity||
      !sameVector(previous.prior,options.prior)||!sameVector(previous.sourceRaw,options.sourceRaw)||
      !sameVector(previous.solved,options.solved)||!sameVector(previous.blendRaw,blend?.raw)){
      base=solve(values,{...options,native})
      fitKey={key:identity,revision:++fitRevision,
        prior:snapshotVector(previous?.prior,options.prior),
        sourceRaw:snapshotVector(previous?.sourceRaw,options.sourceRaw),
        solved:snapshotVector(previous?.solved,options.solved),
        blendRaw:snapshotVector(previous?.blendRaw,blend?.raw)}
    }
    // Release may repeat the last target. Reuse its exact native solve,
    // but rebuild the sculpt and pose without the temporary equilibrium.
    const neckFit=options.head?.neckFit
    const {proportions,proportionVersion=1,localContours,...sculpt}=options.detail??{}
    // A live drag only needs positions and joints for the viewport. Each
    // intermediate stage would compute normals and tape readings that the
    // next stage replaces; release still runs the complete measurement.
    const fast=options.preview===true&&!preview?.sample
    const shapeKey=JSON.stringify([fitKey.revision,sculpt,options.clean,!!preview,neckFit,fast])
    if(anatomyKey!==shapeKey){
      const {breasts,glutes,...detail}=sculpt
      // A measurement changes the native shape under a fixed sculpt. Keep
      // offsets relative to that shape, never to the previous drag sample.
      const direct=preview&&!detail.sections&&!(options.clean??!reference)&&(breasts||glutes)
      if(direct&&preview.sculpt){
        const positions=base.positions.slice(),joints=base.joints.slice()
        preview.sculpt.surface(positions)
        preview.sculpt.skeleton(joints)
        anatomy={...base,positions,joints,surveyCorrection:preview.sculpt.surveyCorrection}
      }else{
        const remeasure=!direct&&!fast
        anatomy=refine(base,detail,null,remeasure)
        if(detail.survey||neckFit)anatomy=applySurveyCorrection(data,anatomy,detail,remeasure,neckFit)
        if(direct&&preview.fixedSculpt)preview.sculpt={
          surface:displacement(base.positions,anatomy.positions),
          skeleton:displacement(base.joints,anatomy.joints),
          surveyCorrection:anatomy.surveyCorrection
        }
      }
      if(options.detail?.sections)anatomy=fitSections(data,anatomy,options.detail)
      if(options.clean??!reference)anatomy=clean(anatomy,{sectionFolds:!!options.detail?.sections})
      // Section edits move surface anchors. The survey's profile pass
      // preserves them and only core-driven twist joints need updating.
      if(options.detail?.sections||anatomy.surveyCorrection){
        const {positions,joints}=anatomy
        const solved=options.detail?.sections?joints:helperJoints
        if(solved!==joints)solved.set(joints)
        if(reference&&native?.updateBind)native.updateBind(positions,solved)
        else updateHelpers(data,positions,solved)
        if(solved!==joints)for(const [id] of data.dependent)
          joints.set(solved.subarray(id*3,id*3+3),id*3)
      }
      // With no measurement worker, a fast torso sculpt still needs its
      // vertices but not a fresh tape solve or intermediate normal pass.
      // shapeTorso's preview path reuses the existing tape anchors; the final
      // posed normals below remain exact. Release takes the full path.
      const torsoPreview=fast&&!preview&&(breasts||glutes)?{}:preview
      const beforeTorso=anatomy
      anatomy=shapeTorso(data,anatomy,breasts,glutes,native,torsoPreview)
      // Keep the pre-torso anchor available to a subsequent tissue preview.
      if(fast&&!preview&&anatomy!==beforeTorso&&anatomy.torsoBase==null)
        anatomy={...anatomy,torsoBase:beforeTorso.positions}
      anatomyKey=shapeKey
      anatomyRevision++
    }
    // Match the effective controls read by the rest sculpt, including local
    // overrides of mirrored values. Gestures and raised nail plates use the
    // current settings below without invalidating the fitted skin.
    const leftShape=controlsFor(options.digits,'left','shape'),rightShape=controlsFor(options.digits,'right','shape')
    const residual=(leftShape?.footResidual||rightShape?.footResidual)?footResidualRevision:0
    const sculptKey=JSON.stringify([anatomyRevision,leftShape,rightShape,proportions,proportionVersion,residual])
    if(sculptKey!==digitKey){
      digitRest=options.digits?digits.sculpt(anatomy,options.digits):anatomy
      digitRest=shapeProportions(data,digitRest,proportions,proportionVersion,!fast)
      digitKey=sculptKey
      digitRevision++
    }
    const profileKey=JSON.stringify([digitRevision,localContours])
    if(profileKey!==contourKey){
      contourRest=shapeContour(data,digitRest,localContours,!fast)
      contourKey=profileKey
      contourRevision++
    }
    const facePreview=options.posePreview?.face
    const cache=JSON.stringify([contourRevision,options.head,!!options.inspectTeeth,!!facePreview])
    // Colour, light and material edits leave every shape input untouched.
    // Reuse the last solved frame instead of skinning and re-normalling it.
    const resultKey=cache+'|'+poseId+'|'+JSON.stringify([options.digits,options.angles,options.amount,options.correctives,options.translations,options.poseOffsets,options.ground!==false,options.footContact,options.fittedArms===true,options.surfaceRelief,!!options.posePreview,fast])
    if(!preview&&resultKey===memoKey)return memo
    if(cache!==key){
      rest=contourRest
      if(head&&options.head)rest=head.apply(rest,options.head,!!options.inspectTeeth,facePreview)
      key=cache
    }
    const opts=options.digits?{...options,angles:digits.angles(options.digits,options.angles,poseId,options.amount)}:options
    if(preview?.skin)opts.previewSkin=preview.skin
    const out=digits.finish(pose(rest,poseId,opts),options.digits,{rest,ground:options.ground!==false,footContact:options.footContact})
    if(preview)preview.skin=out.skin
    poseTorso(data,rest,out,preview??options.posePreview)
    const n=normals(out.positions,data.triangles,normal)
    memoKey=resultKey
    return memo={...out,seated:poseId==='sitting'&&(options.amount??1)>.99,digits:options.digits,head:rest.head,normals:n,restPositions:rest.positions,restBodyPositions:contourRest.positions,restJoints:rest.joints,restRotations:rest.rotations,
      shinDefinition:shinGain(options.detail),creatorValues:base.values,creatorSamples:base.samples,values:rest.values,samples:rest.samples,stature:rest.stature,raw:rest.raw,globals:rest.globals,rest}
  }
  if(options.native??(!options.bytes&&typeof window!=='undefined'))await enableReference()
  options.onProgress?.(1)
  return {...data,engine:'epic',presets,poses,controls,evaluate,designRest,fitter,ranges,rangeTable,enableHead,enableReference,get native(){return native},get nailMask(){return digits.nailMask},
    get head(){return head}}
}
