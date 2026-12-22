import {bindExpressions} from './expressions.js'

export function attachPortrait(head,card){
  if(card.expressions)head.mappedExpressions=bindExpressions(card.rawControls,card.expressions)
  const {handles,markers,gauges,layout,fit,rawControls}=card
  const gauge=id=>gauges.find(row=>row.id===id)
  const points={}
  for(const [name,id] of [['eye_corner_inner','innerEyes'],['eye_corner_outer','outerEyes'],['mouth_corner','mouthWidth']]){
    points['pt_'+name+'_l']=gauge(id).a
    points['pt_'+name+'_r']=gauge(id).b
  }
  points.pt_lip_upper_outer_m=gauge('lipHeight').a
  points.pt_lip_lower_outer_m=gauge('lipHeight').b
  const names=Object.fromEntries(markers.map(({id,vertex})=>[id,vertex]))
  for(const p of head.patches){
    const handle=handles.find(h=>h.id===p.id)
    if(!handle){
      if(p.id!=='neck')throw Error('Missing face handle')
      p.limits={min:[0,0,0],max:[0,0,0],minRotation:[0,0,0],maxRotation:[0,0,0],minScale:1,maxScale:1}
      continue
    }
    names['gizmo_'+p.id]=handle.vertex
    p.limits=handle.limits
  }
  const mirror=Uint16Array.from(card.mirror)
  if(mirror.length!==fit.gains.length||mirror.some((j,i)=>mirror[j]!==i))throw Error('Invalid facial symmetry')
  Object.assign(head,{points,markers:names,mirror,raw:rawControls,library:[],
    fit:Float32Array.from(fit.transform),mask:Float32Array.from(fit.gains),
    eyeLeftFaces:Uint16Array.from(layout.eyeLeft),eyeRightFaces:Uint16Array.from(layout.eyeRight),
    teethFaces:Uint16Array.from(layout.teeth),toothUV:Float32Array.from(layout.toothUV),
    strips:Uint16Array.from(layout.strips),stripCounts:Uint16Array.from(layout.stripCounts),
    stripTop:Uint8Array.from(layout.stripTop),lashAtlasVertex:Uint16Array.from(layout.cardvertex),
    lashAtlasFaces:Uint16Array.from(layout.cardfaces),lashAtlasUV:Float32Array.from(layout.carduv),
    assetLashes:Float32Array.from(card.assetLashes),rootIds:Uint16Array.from(card.roots),
    rootOffsets:Uint32Array.from(card.rootOffsets)})
}
