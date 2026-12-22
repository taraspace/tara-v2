import {refineSurface} from './surface.js'
import {smooth,extent,normals} from '../math/mesh.js'
import {tapeSamples,readMeasures} from '../epic/tapes.js'

// Catmull-Rom interpolation of a small table of measurements. Distances
// down from the crown and anterior offsets are fractions of model height.
// Lateral and sagittal gains are percentages, independent of the pose.
export function validateSections({units,rows,armOffset}){
  if(!Number.isFinite(units)||!(units>0)||!Array.isArray(rows)||rows.length<2||rows.some((r,i)=>
    !Array.isArray(r)||r.length!==4||!r.every(Number.isFinite)||
    (i&&r[0]<=rows[i-1][0])||Math.abs(r[1])>50||Math.abs(r[2])>50||Math.abs(r[3])>units*.08
  ))throw Error('Invalid body section measurements')
  if(!Number.isFinite(armOffset)||Math.abs(armOffset)>units*.08)
    throw Error('Invalid arm depth')
}
function profile({units,rows}){
  const last=rows.length-1
  const table=new Float32Array(2001*3)
  for(let k=0,i=0;k<=2000;k++){
    const level=units*k/2000
    while(i<last-1&&rows[i+1][0]<level)i++
    const a=rows[Math.max(i-1,0)],b=rows[i],c=rows[i+1],d=rows[Math.min(i+2,last)]
    const span=c[0]-b[0],t=Math.max(0,Math.min(1,(level-b[0])/span))
    for(let j=1;j<=3;j++){
      const m=span*(c[j]-a[j])/(c[0]-a[0]),n=span*(d[j]-b[j])/(d[0]-b[0])
      table[3*k+j-1]=(b[j]+(c[j]-b[j])*t*t*(3-2*t)+t*(1-t)*(m*(1-t)-n*t))/(j===3?units:100)
    }
  }
  return table
}

export function fitSections(data,rest,detail){
  const shape=detail.sections
  validateSections(shape)
  const field=profile(shape)
  const positions=rest.positions.slice(),joints=rest.joints.slice()
  const [bottom,top]=extent(positions),height=top-bottom
  const {anchor,jointNames}=data
  const joint=k=>3*jointNames.indexOf(k)
  const legs=['_l','_r'].map(s=>[joint('thigh'+s),joint('calf'+s),joint('foot'+s)])
  const width=(detail.sectionWidth??100)/100,depth=(detail.sectionDepth??100)/100
  function warp(p,i,arm){
    const x=p[i],y=p[i+1],z=p[i+2],v=(top-y)/height
    // Interpolate between stations too. Rounding introduces steps across
    // neighboring faces when a relatively steep profile changes scale.
    const row=Math.max(0,Math.min(2000,v*2000)),lo=Math.min(1999,Math.floor(row))
    const k=lo*3,t=row-lo
    const sample=j=>field[k+j]+t*(field[k+3+j]-field[k+j])
    const [hip,knee,ankle]=legs[+(x<0)]
    const base=rest.joints
    const [a,b]=y>base[knee+1]?[hip,knee]:[knee,ankle]
    const f=Math.min(1,Math.max(0,(y-base[b+1])/(base[a+1]-base[b+1])))
    // Center each leg on its own fitted bone. A smooth transition at the
    // pelvis keeps the shared midline connected. Exclude the arms in A-pose.
    const leg=smooth(.505,.546,v)*smooth(0,.026,Math.abs(x)/height)
    const cx=(base[b]+(base[a]-base[b])*f)*leg
    const cz=(base[b+2]+(base[a+2]-base[b+2])*f)*leg
    p[i]+=width*(1-arm)*(x-cx)*sample(0)
    p[i+2]+=depth*((1-arm)*((z-cz)*sample(1)+height*sample(2))+arm*height*shape.armOffset/shape.units)
  }
  for(let i=0;i<positions.length;i+=3){
    const arm=smooth(.146,.227,Math.abs(anchor[i]))*smooth(.68,.83,anchor[i+1])
    warp(positions,i,arm)
  }
  for(let i=1;i<jointNames.length;i++){
    const arm=/^(upperarm|lowerarm|wrist|hand|middle|index|ring|pinky|thumb|elbow)_/.test(jointNames[i])
    warp(joints,3*i,+arm)
  }
  if(shape.surface)refineSurface(data,positions,shape.surface)
  const n=normals(positions,data.triangles),cm=Float32Array.from(positions,x=>100*x)
  const samples=tapeSamples(data,cm,n),values=readMeasures(data,samples,cm,rest.raw)
  return {...rest,positions,joints,normals:n,samples,values}
}
