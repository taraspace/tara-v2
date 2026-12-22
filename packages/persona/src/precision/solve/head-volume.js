// Rasterize in the registered head frame (millimetres). Sweep signed crossings
// along Z at voxel centres. This avoids allocating a dense 3D array or a second
// BVH for a multi-million triangle scan. Never use a cropped face as a solid.
import {Matrix4,Vector3} from 'three'
import {HEAD} from '../../head/archive.js'
import {point} from './surface.js'

const nx=220,ny=280,x0=-110,y0=-150,z0=-200,z1=100
const ceil=v=>Math.ceil(v-.5)
export function columns(p,t,n=p.length/3){
  const rays=new Array(nx*ny)
  let clipped=false,work=0
  for(let k=0;k<t.length;k+=3){
    const i=t[k]*3,j=t[k+1]*3,l=t[k+2]*3
    if(Math.max(i,j,l)>=3*n)continue
    const x=p[i],y=p[i+1],z=p[i+2]
    const ax=p[j]-x,ay=p[j+1]-y,bx=p[l]-x,by=p[l+1]-y
    const det=ax*by-ay*bx
    if(Math.abs(det)<1e-10)continue
    const left=ceil(Math.min(x,p[j],p[l])),right=ceil(Math.max(x,p[j],p[l]))
    const bottom=ceil(Math.min(y,p[j+1],p[l+1])),top=ceil(Math.max(y,p[j+1],p[l+1]))
    if(top>y0+ny||top> -65&&(left<x0||right>x0+nx))clipped=true
    work+=Math.max(0,Math.min(top,y0+ny)-Math.max(bottom,y0))*Math.max(0,Math.min(right,x0+nx)-Math.max(left,x0))
    if(work>80_000_000)throw Error('Excessive overlap in head scan')
    for(let Y=Math.max(bottom,y0);Y<Math.min(top,y0+ny);Y++){
      for(let X=Math.max(left,x0);X<Math.min(right,x0+nx);X++){
        // Fixed sub-micron shift avoids exact shared edges on grid-aligned meshes.
        const dx=X+.5000013-x,dy=Y+.5000027-y
        const u=(dx*by-dy*bx)/det,v=(dy*ax-dx*ay)/det
        if(u<0||v<0||u+v>1)continue
        const depth=ceil(z+u*(p[j+2]-z)+v*(p[l+2]-z))
        if((depth<z0||depth>z1)&&Y> -65)clipped=true
        const ray=rays[(Y-y0)*nx+X-x0]??=[]
        if(ray.length>=128)throw Error('Too many overlapping surfaces in head scan')
        ray.push(2*depth+(det>0?1:0))
      }
    }
  }
  return {rays,clipped}
}

function span(ray,row,x,y){
  row.fill(0)
  if(!ray)return true
  ray.sort((a,b)=>a-b)
  let start,winding=0
  for(const code of ray){
    const end=code>>1
    if(!winding)start=end
    winding+=code&1?1:-1
    if(!winding)row.fill(1,Math.max(0,start-z0),Math.max(0,end-z0))
  }
  // Compare skin envelopes across a closed mouth, excluding internal returns.
  if(!winding&&x<44&&y> -120&&y< -60){
    const first=row.indexOf(1,-50-z0),last=row.lastIndexOf(1)
    if(first>=0&&last>=30-z0)row.fill(1,first,last)
  }
  return !winding
}

export function overlap(scan,model){
  const a=new Uint8Array(z1-z0),b=a.slice()
  const groups=Array.from({length:6},()=>[0,0,0,0])
  let open=0,compared=0
  for(let i=0;i<nx*ny;i++){
    if(!scan.rays[i]&&!model.rays[i])continue
    const x=Math.abs(i%nx+x0+.5),y=Math.floor(i/nx)+y0+.5
    if(!span(scan.rays[i],a,x,y)||!span(model.rays[i],b,x,y)){open++;continue}
    compared++
    const eye=((x-33)/27)**2+((y+25)/15)**2<=1
    for(let k=0;k<a.length;k++){
      const bit=a[k]+2*b[k]
      if(!bit)continue
      const z=k+z0+.5
      if(y<Math.max(-146,Math.min(-68,-68-.62*(z+115)))||eye&&z>=10||
        x>=62&&y>=-84&&y<=-5&&z>=-96&&z<=-34)continue
      const group=y>=48?1:z< -95?2:y>=0&&z>=0?3:z>=0?4:5
      groups[0][bit]++;groups[group][bit]++
    }
  }
  const regions={}
  const names=['All','Crown','Back','Forehead','Face','Sides']
  groups.forEach(([,missing,extra,both],i)=>{
    const union=missing+extra+both
    if(union)regions[names[i]]={iou:both/union,missingMl:missing/1000,extraMl:extra/1000,unionMl:union/1000}
  })
  const clipped=scan.clipped||model.clipped
  const valid=!clipped&&open<=.01*compared&&groups.every((g,i)=>i===0||g[3]>0)
  return {pitchMm:1,open,compared,clipped,valid,regions}
}

export function scanGrid(scan,registration){
  const m=new Matrix4().fromArray(registration.matrix),v=new Vector3()
  const p=scan.attributes.position.array,q=new Float32Array(p.length)
  for(let i=0;i<p.length;i+=3)v.fromArray(p,i).applyMatrix4(m).toArray(q,i)
  return columns(q,scan.index.array)
}

export function modelGrid(data,p){
  const n=Math.min(HEAD,p.length/3),q=new Float32Array(3*n)
  for(let i=0;i<n;i++)point(p,i).toArray(q,3*i)
  return columns(q,data.triangles,n)
}
