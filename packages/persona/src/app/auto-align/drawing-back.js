import {backFrame} from '../../epic/back-surface.js'
import {clamp} from '../../math/mesh.js'
import {pinned} from '../fit-targets.js'
import {neckSections,shapeNeck} from '../../survey/neck.js'
import {fairTorso} from '../../survey/fair.js'
import {step} from '../../precision/solve/step.js'

const fields=['neckBack','shoulderBlade'].map(key=>neckSections.find(([id])=>id===key))

// Intersect the unposed back with a horizontal row of rays. Keep the
// corresponding material points to measure how each survey control acts.
export function backSection({triangles,anchor},p,xs,y){
  const row=Array.from(xs,()=>({z:Infinity}))
  for(let i=0;i<triangles.length;i+=3){
    const a=3*triangles[i],b=3*triangles[i+1],c=3*triangles[i+2]
    const ay=p[a+1],by=p[b+1],cy=p[c+1]
    if(y<Math.min(ay,by,cy)||y>Math.max(ay,by,cy))continue
    const ax=p[a],dx=p[b]-ax,ex=p[c]-ax,dy=by-ay,ey=cy-ay
    const area=dx*ey-dy*ex
    if(Math.abs(area)<1e-12)continue
    for(let j=0;j<xs.length;j++){
      const x=xs[j]-ax,u=(x*ey-(y-ay)*ex)/area,v=(dx*(y-ay)-dy*x)/area
      if(u<0||v<0||u+v>1)continue
      const at=(q,k)=>q[a+k]*(1-u-v)+q[b+k]*u+q[c+k]*v
      const z=at(p,2)
      if(z<row[j].z)row[j]={z,point:[at(anchor,0),at(anchor,1),at(anchor,2)]}
    }
  }
  if(row.every(s=>s.point))return row
}

// The side outline can sit on either blade and leave the middle hollow.
// Bring the spine to the existing envelope and round the upper trapezius
// towards the arm sockets. Keep some bilateral relief for the scapulae.
export function shapeBack(body,state,base){
  const {restPositions,restJoints}=base
  if(!state.custom||!restJoints||!restPositions||!body.triangles||!body.anchor)return state
  const {detail}=state,survey=detail.survey??{}
  if(state.targets&&fields.some(([,,,pin])=>pinned(state,pin)))return state
  const joint=name=>body.jointNames.indexOf(name)*3
  const l=joint('upperarm_l'),r=joint('upperarm_r'),n=joint('neck_01')
  if(Math.min(l,r,n)<0)return state
  const shoulder=(restJoints[l+1]+restJoints[r+1])*.5,h=restJoints[n+1]-shoulder
  const radius=Math.abs(restJoints[l]-restJoints[r])*.5,center=restJoints[n]
  if(!(radius>0&&h>0))return state
  // Include the contour pass's default fairing once when fitting a new
  // drawing. On an already fitted project the bind surface includes it.
  let p=restPositions
  if(detail.localContours?.backBlend==null&&body.topology){
    p=new Float32Array(restPositions)
    fairTorso(body,p,0,0,0,1)
  }
  const xs=[0,-.4,.4,-.6,.6,-.9,.9,-.2,.2].map(x=>center+radius*x)
  const rows=[.2,.4,.6].map(t=>backSection(body,p,xs,shoulder+t*h)).filter(Boolean)
  if(rows.length<2)return state
  const rhs=[],samples=[],points=[]
  // A parabola with a horizontal tangent at the spine reaches (2/3)^2
  // of the drop to the socket at two thirds of the transverse distance.
  const q=4/9
  const curve=(mid,blade,outer)=>blade-mid-q*(outer-mid)
  for(const row of rows){
    for(const hit of row){
      hit.index=points.length
      points.push(...hit.point)
    }
    const [mid,a,b]=row
    const valley=mid.z-Math.max(a.z,b.z)
    if(valley<radius*.01)continue
    for(const side of [0,1]){
      const blade=row[3+side],outer=row[5+side]
      const excess=-curve(mid.z,blade.z,outer.z)-radius*.025
      if(excess<=0)continue
      rhs.push(-valley*1000,excess*1000)
      samples.push([mid,blade,outer])
    }
  }
  if(samples.length<4)return state
  // Sample unit displacements on the same material points, then solve the
  // coupled correction in millimetres without touching joints or poses.
  const slope=survey.napeSlope??0
  function offset(values){
    const out=new Float64Array(points.length)
    shapeNeck(points,out,{napeSlope:slope,...values})
    return out
  }
  const rest=offset({})
  const size=detail.proportions??{}
  // Approximate depth scaling midway through the rib-to-neck transition.
  const gain=1+((size.neck??0)+(size.ribDepth??0))*.005
  const basis=fields.map(([key])=>{
    const out=offset({[key]:1})
    return ({index:i})=>(out[i+2]-rest[i+2])*1000*gain
  })
  const cols=basis.map(dz=>samples.flatMap(([mid,blade,outer])=>
    [dz(mid),curve(dz(mid),dz(blade),dz(outer))]))
  const params=fields.map(([key,,limit])=>{
    const value=survey[key]??0
    return key==='neckBack'?{lo:0,hi:limit-value}:{lo:-limit-value,hi:0}
  })
  const delta=step(cols,rhs,[0,0],params,.08)
  // A short central trough can vanish before the deeper lateral samples
  // settle. Bound the spine correction by the original side silhouette.
  const [back,wing]=basis
  for(const row of rows){
    const limit=Math.min(...row.map(hit=>hit.z))-radius*.012
    for(const hit of row){
      const rate=-back(hit)
      if(rate>0)delta[0]=Math.min(delta[0],((hit.z-limit)*1000+wing(hit)*delta[1])/rate)
    }
  }
  const next={...survey}
  fields.forEach(([key],i)=>{next[key]=+((survey[key]??0)+delta[i]).toFixed(1)})
  if(fields.every(([key])=>next[key]===(survey[key]??0)))return state
  return {...state,detail:{...detail,survey:next}}
}

// Regularize the unobserved depth of a smooth standing torso. Measure on
// the final bind surface, after the silhouette solve and posterior fairing.
// Use shoulder span for the scale, and leave authored controls alone.
export function backDefinition(body,state,m){
  const {restJoints,restPositions}=m
  const frame=backFrame(body,restJoints)
  const prior=state.detail.localContours
  if(!frame||!prior||!body.anchor||!body.triangles||!restPositions)return state
  const {base,height,radius,center}=frame
  const xs=[0,-.13,.13,-.34,.34].map(u=>center+u*radius)
  const rows=[.245,.345,.48,.59,.9,.973,1.021].map(v=>
    backSection(body,restPositions,xs,base+height*v))
  if(rows.some(row=>!row||row.some(p=>p.point[2]>-.01)))return state
  const [hip,waist,lower,ribs,chest,blades,shoulders]=rows
  const relief=([c,l,r])=>c.z-.5*(l.z+r.z)
  const upper=([c,,,l,r])=>relief([c,l,r])
  // The midline should turn gradually through the lumbar region. Use
  // chord departures so a change in stance cannot shift the whole back.
  const bend=waist[0].z-(.5745*hip[0].z+.4255*lower[0].z)
  const taper=ribs[0].z-(.5586*waist[0].z+.4414*chest[0].z)
  const reach=waist[0].z-chest[0].z
  const size=radius*1000
  const next={...prior}
  function adjust(key,distance,limit){
    if(prior[key]!=null)return
    const mm=clamp(1000*distance,0,Math.min(limit,size*.03))
    if(mm>=.25)next[key]=+mm.toFixed(2)
  }
  adjust('bladeRelief',.034*radius-(upper(blades)+upper(shoulders))*.5,5)
  adjust('spineRelief',1.5*(.025*radius-relief(lower)),2.4)
  if(reach>.07*radius&&reach<.55*radius){
    adjust('ribSweep',.049*reach-taper,3)
    adjust('lumbarFill',bend-.028*radius,3.6)
  }
  return Object.keys(next).length===Object.keys(prior).length?state:
    {...state,detail:{...state.detail,localContours:next}}
}
