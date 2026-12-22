import {lipField} from '../portrait/vermilion.js'
import {lipMapWidth as W,lipMapHeight as H} from './map.js'

// Compensate for horizontal surface motion caused by pose, camera roll
// and perspective foreshortening. Keep the observed top and bottom of
// each strip as anchors so an inaccurate fit cannot sample the aperture.
const nx=32,ny=16
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x))
const mix=(a,b,t)=>a+(b-a)*t
export function registerChart(chart,{anchor,engine},positions,view){
  const field=lipField({anchor,engine}).array
  const {yaw=0,pitch=0,roll=0}=view
  const cy=Math.cos(yaw),sy=Math.sin(yaw),cp=Math.cos(pitch),sp=Math.sin(pitch)
  const project=i=>{
    const x=positions[i],y=positions[i+1],z=positions[i+2]
    return Math.cos(roll)*(cy*x-sy*z)+Math.sin(roll)*(cp*y+sp*(sy*x+cy*z))
  }
  const left=project(3*12074),span=project(3*6135)-left
  if(!(span>.012))return chart
  const offsets=new Float32Array((nx+1)*(ny+1)),weights=new Float32Array(offsets.length)
  // Pool displacements, not positions. This keeps a neutral frontal
  // projection close to the identity even on a nonuniform mesh.
  for(let i=0;i<field.length;i+=3){
    if(field[i]<-.5||field[i+2]<.55||Math.abs(field[i+1])>1.1)continue
    const u=.5+anchor[i]/.0508,v=.5-.5*field[i+1]
    const delta=clamp((project(i)-left)/span-u,-.16,.16)
    for(let x=Math.max(0,Math.ceil(nx*u-4));x<=Math.min(nx,nx*u+4);x++)
      for(let y=Math.max(0,Math.ceil(ny*v-4));y<=Math.min(ny,ny*v+4);y++){
        const weight=field[i+2]*Math.exp(-.29*((nx*u-x)**2+(ny*v-y)**2))
        const j=y*(nx+1)+x
        offsets[j]+=delta*weight
        weights[j]+=weight
      }
  }
  for(let j=0;j<offsets.length;j++)offsets[j]/=Math.max(1,weights[j])
  const result=new Uint8ClampedArray(chart.length)
  for(let y=0;y<H;y++){
    const v=(y+.5)*ny/H,row=Math.floor(v),dy=v-row
    for(let x=0;x<W;x++){
      const u=(x+.5)*nx/W,col=Math.floor(u),dx=u-col
      const i=row*(nx+1)+col,j=i+nx+1
      const delta=mix(mix(offsets[i],offsets[i+1],dx),mix(offsets[j],offsets[j+1],dx),dy)
      const s=clamp(x+delta*W*clamp(Math.min(u,nx-u)/4,0,1),0,W-1)
      const a=Math.floor(s),k=4*(a+y*W),r=4*(x+y*W)
      for(let c=0;c<3;c++)result[r+c]=mix(chart[k+c],chart[k+c+(a===W-1?0:4)],s-a)
      result[r+3]=255
    }
  }
  return result
}
