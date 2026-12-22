import {nativeIdentity} from './library.js'
import {HEAD} from './archive.js'
const regionNames={
  skullTop:'Crown',skullSide:'Temple',skullBack:'Back of head',forhead:'Brow ridge',
  forheadTop:'Forehead',cheekbone:'Cheekbone',cheek:'Cheek',eye:'Eye',ear:'Ear',
  mouth:'Mouth',chin:'Chin',jaw:'Jaw',nose:'Nose',neck:'Neck'
}
const features={
  2879:'Lower lip',2909:'Upper lip',2935:'Nasal bridge',2949:'Forehead',2982:'Under chin',
  2988:'Throat',3022:'Occiput',3027:'Upper nape',3033:'Nape',3121:'Lower lip contour',
  3667:'Smile line',3891:'Outer eye corner',4019:'Inner eye corner',4050:'Upper lid',
  4384:'Earlobe',5111:'Cheekbone',5117:'Inner brow',5118:'Brow tail',5120:'Brow arch',
  5239:'Forehead side',5339:'Jaw angle',5369:'Cheek',5542:'Chin width',6099:'Upper lip contour',
  6135:'Mouth corner',6405:'Lip line',7518:'Outer lid fold',7547:'Inner lid fold',
  7636:'Lower lid',8020:'Lower helix',8143:'Upper helix',9819:'Nasal root',9921:'Zygomatic arch',
  10731:'Cranial width',10985:'Jaw line',11424:'Nostril wing',11754:'Neck width',
  12691:'Lip seal',16044:'Glabella',16642:'Crown',16958:'Chin point',17088:'Nose tip',
  17148:'Nose base',22111:'Tragus',22588:'Nose sidewall',23051:'Temple',23251:'Occipital width'
}
const title=id=>regionNames[id.replace(/_[LR]$/,'')]||id
const suffix=id=>id.endsWith('_L')?' · L':id.endsWith('_R')?' · R':''
const other=id=>id.endsWith('_L')?id.slice(0,-1)+'R':id.endsWith('_R')?id.slice(0,-1)+'L':id

// Like the native editor, average the measured bounds with their reflection.
// Positions are offsets from patch centres in millimetres here.
function limits(db,p){
  const a=db.bounds[p.index],b=db.bounds[db.byName[other(p.id)].index]
  function side(k,rot){
    return a[k].map((v,i)=>{
      const flip=(i===0)!==rot
      const q=flip?-b[k^1][i]:b[k][i]
      const result=(v+q)*.5
      return rot?result:(result-p.origin[i])*10
    })
  }
  return {min:side(0,false),max:side(1,false),minRotation:side(2,true),maxRotation:side(3,true),
    minScale:(a[4]+b[4])*.5,maxScale:(a[5]+b[5])*.5}
}
export function markerSet(db){
  const gizmos=[]
  for(const p of db.patches){
    const vertex=db.markers['gizmo_'+p.id]
    p.mirror=other(p.id)
    if(db.bounds)p.limits=limits(db,p)
    if(vertex===undefined)continue
    gizmos.push({id:p.id,vertex,label:title(p.id)+suffix(p.id),mirror:p.mirror,region:p.id,limits:p.limits})
  }
  const base=Object.entries(db.markers).filter(([name])=>name.startsWith('landmark_')).sort(([a],[b])=>a.localeCompare(b))
  const original=new Map(base.map(([id,v])=>[v,id]))
  let key,cache
  function markers({preset,added=[],removed=[],symmetry=true,pairedLayout=false}={}){
    symmetry=symmetry||pairedLayout
    const template=nativeIdentity(db,preset)
    const next=JSON.stringify([template?.id,added,removed,symmetry])
    if(next===key)return cache
    const ids=template?new Map(template.markers.map(v=>[v,original.get(v)||'vertex_'+v])):new Map(original)
    function add(v){
      if(!Number.isInteger(v)||v<0||v>=HEAD)return
      // A removed built-in point can be added again. The editor appends it
      // to the current list. The DMT matrix and .face use this order.
      ids.delete(v)
      ids.set(v,original.get(v)||'vertex_'+v)
    }
    for(const item of added){
      const v=Number(item?.vertex??item)
      add(v)
      if(symmetry)add(db.mirror[v])
    }
    const omit=new Set(removed.map(String))
    const out=[]
    for(const [vertex,id] of ids){
      const opposite=db.mirror[vertex]
      const mirror=ids.get(opposite)
      if(omit.has(id)||omit.has(String(vertex))||(symmetry&&(omit.has(mirror)||omit.has(String(opposite)))))continue
      const region=db.patches[db.strongest[vertex]].id
      const side=opposite===vertex?'':db.native[3*vertex]>0?' · L':' · R'
      const name=features[vertex]||features[opposite]||title(region)+' '+vertex
      out.push({id,vertex,mirror,region,label:name+side,custom:!original.has(vertex)})
    }
    key=next;cache=out
    return out
  }
  const keyFor=v=>original.get(v)||'vertex_'+v
  function pair(v){
    if(!Number.isInteger(v)||v<0||v>=HEAD||db.mirror[v]>=HEAD||db.mirror[db.mirror[v]]!==v)throw Error('Choose a point on the editable face.')
    const other=db.mirror[v]
    return v===other?[v]:[v,other]
  }
  function writeLayout(h,v,add){
    const both=pair(v),current=markers(h)
    if(add===current.some(m=>m.vertex===v))return false
    if(add&&current.length+both.length>512)throw Error('Remove another landmark before adding this pair.')
    const keys=both.flatMap(id=>[String(id),keyFor(id)])
    h.pairedLayout=true
    h.added=(h.added||[]).filter(x=>!both.includes(Number(x?.vertex??x)))
    h.removed=(h.removed||[]).filter(x=>!keys.includes(String(x)))
    if(add)h.added.push(v)
    else{
      h.removed.push(...both.map(keyFor))
      h.pins=(h.pins||[]).filter(id=>!keys.includes(id))
    }
    return true
  }
  return {gizmos,landmarks:markers(),markers,writeLayout}
}

export function measurements(db){
  const points=db.points
  const gauges=[
    ['headWidth','Head width',10731,16739],
    ['faceHeight','Forehead to chin',2949,16958],
    ['cheekWidth','Cheekbone span',9921,15919],
    ['jawWidth','Jaw width',5339,2268],
    ['innerEyes','Inner eye distance',points.pt_eye_corner_inner_l,points.pt_eye_corner_inner_r],
    ['outerEyes','Outer eye distance',points.pt_eye_corner_outer_l,points.pt_eye_corner_outer_r],
    ['eyeWidthL','Eye width · L',points.pt_eye_corner_inner_l,points.pt_eye_corner_outer_l],
    ['eyeWidthR','Eye width · R',points.pt_eye_corner_inner_r,points.pt_eye_corner_outer_r],
    ['noseLength','Nose bridge to tip',2935,17088],
    ['noseWidth','Nose width',11424,17468],
    ['mouthWidth','Mouth width',points.pt_mouth_corner_l,points.pt_mouth_corner_r],
    ['lipHeight','Lip height',points.pt_lip_upper_outer_m,points.pt_lip_lower_outer_m],
    ['philtrum','Philtrum length',17148,points.pt_lip_upper_outer_m],
    ['chinHeight','Chin height',2879,16958]
  ]
  return m=>{
    const p=m.positions
    return gauges.map(([id,label,a,b])=>{
      const u=a*3,v=b*3
      const value=1000*Math.hypot(p[u]-p[v],p[u+1]-p[v+1],p[u+2]-p[v+2])
      return {id,label,a,b,value,unit:'mm'}
    })
  }
}
