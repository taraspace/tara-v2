import {fairTorso} from './fair.js'
import {contourWeights,shapeContours} from './contours.js'
import {smooth,topology} from '../math/mesh.js'

export const surfaceControls=[
  ['shoulderSlope','Shoulder slope',-10,10],['shoulderLine','Collar to shoulder',-8,12],
  ['scapula','Shoulder blade contour',-12,32],['backArc','Upper back curve',-12,18],['underarm','Underarm curve',-5,7],['shoulderBlend','Shoulder smoothing',0,100,'%'],
  ['bustLift','Bust lift',-12,24],['bustSpan','Bust spacing',-14,26],
  ['bustDepth','Bust projection',-12,12],['bustFill','Upper fullness',-8,12],
  ['bustSize','Bust volume',-15,15,'%'],['chestSlope','Chest slope',-8,24],
  ['bustCurve','Bust curve',-6,14],['bustRound','Bust roundness',-6,18],
  ['chestBlend','Chest smoothing',0,100,'%'],['belly','Lower abdomen',-16,16],
  ['seatLift','Seat lift',-12,24],['seatDepth','Seat projection',-12,12],
  ['hipRound','Seat roundness',-6,18],['hipBlend','Hip to thigh transition',-6,16],
  ['seatBlend','Hip smoothing',0,100,'%'],['softness','Surface smoothing',0,100,'%']
]

// Neutral-space masks never move across the mesh as the pose or section
// widths change. Use the two original tape endpoints to locate the bust.
const cache=new WeakMap()
function patches(data){
  if(cache.has(data))return cache.get(data)
  const {anchor:a,vertexCount,triangles}=data
  const {neighbors,offsets}=topology(vertexCount,triangles)
  const centers=data.contours[2].vertex.map(v=>a[3*v+1])
  const center=(centers[0]+centers[1])/2
  const list=[]
  for(let v=0;v<vertexCount;v++){
    const i=v*3,x=Math.abs(a[i]),y=a[i+1],z=a[i+2]
    if(y<.63||y>1.49||x>.26)continue
    const front=smooth(.026,.136,z),back=smooth(.015,-.085,z)
    const chest=front*smooth(.176,.117,x)*smooth(.169,.035,Math.abs(y-center))
    const seat=back*smooth(.68,.84,y)*smooth(1.04,.86,y)*smooth(.188,.10,x)
    const belly=front*smooth(.161,.055,x)*smooth(.133,0,Math.abs(y-.996))
    const torso=smooth(.65,.85,y)*smooth(1.455,1.34,y)*smooth(.23,.144,x)
    const shoulder=smooth(.255,.19,x)*smooth(.098,.17,x)*smooth(.09,.03,Math.abs(y-1.37))
    const slope=smooth(.036,.093,x)*smooth(.164,.104,x)*smooth(1.345,1.431,y)*smooth(1.47,1.435,y)
    const area=Math.max(slope,.56*torso,.71*shoulder,chest,.85*seat,belly)
    if(!area&&!(z<.02&&y>1.26&&y<1.49&&x<.21))continue
    const weight=area*smooth(.006,.045,Math.max(x,(y-.80)*.45))
    const ids=[],weights=[]
    let sum=0
    for(let j=offsets[v];j<offsets[v+1];j++){
      const k=3*neighbors[j]
      if(ids.includes(k))continue
      const w=1/Math.max(.001,Math.hypot(a[k]-a[i],a[k+1]-y,a[k+2]-z))
      ids.push(k);weights.push(w);sum+=w
    }
    if(!sum)continue
    list.push({i,ids,backOnly:!area,contours:contourWeights(x,y,z),weights:weights.map(w=>w/sum),weight,chest,seat,belly,slope,
      outward:Math.sign(a[i])*smooth(0,.092,x),
      upper:smooth(center-.03,center+.066,y),dy:y-center})
  }
  cache.set(data,list)
  return list
}

// Sculpt only the surface. No change to the fitted skeleton or pose.
// Smoothing uses fixed neutral edge weights, independently per axis.
export function refineSurface(data,p,settings){
  const values={}
  for(const [id,,min,max] of surfaceControls){
    const n=settings[id]??0
    if(!Number.isFinite(n)||n<min||n>max)throw Error('Invalid surface control '+id)
    values[id]=n*.001
  }
  const {bustLift,bustSpan,bustDepth,bustFill,bustSize,seatLift,seatDepth,belly,softness,shoulderSlope}=values
  const list=patches(data)
  for(const pt of list){
    const {i,chest,upper,outward,dy,seat}=pt
    shapeContours(pt,p,values)
    p[i]+=chest*outward*.5*bustSpan
    p[i+1]+=chest*(bustLift+dy*bustSize*10)+seat*seatLift-pt.slope*shoulderSlope
    p[i+2]+=chest*(bustDepth+bustFill*upper+.55*bustSize)-seat*seatDepth+pt.belly*belly
  }
  if(!softness)return fairTorso(data,p,values.chestBlend*10,values.seatBlend*10,values.shoulderBlend*10)
  const prev=p.slice(),original=p.slice()
  for(let pass=0;pass<8;pass++){
    prev.set(p)
    for(const {i,ids,weights,weight} of list){
      const factor=weight*softness*7.5
      for(let c=0;c<3;c++){
        let sum=0
        for(let j=0;j<ids.length;j++)sum+=prev[ids[j]+c]*weights[j]
        p[i+c]+=factor*(sum-prev[i+c])
      }
    }
  }
  for(const {i} of list)for(let c=i;c<i+3;c++)p[c]=original[c]+.53*(p[c]-original[c])
  fairTorso(data,p,values.chestBlend*10,values.seatBlend*10,values.shoulderBlend*10)
}
