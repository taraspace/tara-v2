import {smooth} from '../math/mesh.js'
import {stride} from './curves.js'
import {scalpOrigin} from './scalp-field.js'

// Deltas from the current shape. Percentages are around the head axis,
// millimetres are in the same portrait-local frame as the solved curves.
export const fitFields=[
  ['width','Side width',-35,55,'%'],
  ['crown','Crown lift',-30,45,'mm'],
  ['depth','Back depth',-35,60,'%'],
  ['front','Forehead clearance',-25,35,'mm'],
  ['lower','Lower width',-45,65,'%'],
  ['drop','Extend ends',-80,160,'mm'],
  ['forward','Ends forward',-100,100,'mm'],
  ['crests','Crest spacing',-45,55,'%'],
  ['part','Center lift',-18,25,'mm']
]

export function fitShape({out,zones},adjust,{zone,guideFilter}={}){
  if(!adjust||typeof adjust!=='object'||Array.isArray(adjust))throw Error('Expected hair fit adjustments.')
  for(const [key,value] of Object.entries(adjust)){
    const field=fitFields.find(([id])=>id===key)
    if(!field||!Number.isFinite(value)||value<field[2]||value>field[3])
      throw Error('Invalid hair fit adjustment: '+key)
  }
  const {width=0,crown=0,depth=0,front=0,lower=0,drop=0,forward=0,crests=0,part=0}=adjust
  const hits=[]
  for(let id=0;id<out.length/stride;id++){
    if((zone&&zone!==zones[id])||(guideFilter&&!guideFilter.has(id)))continue
    const start=id*stride,shift=[1]
    // Arc length releases the first few centimetres smoothly. Normalizing
    // the ends by lock length also works for a shoulder-length starting cut.
    let arc=0
    for(let i=start+3;i<start+stride;i+=3){
      arc+=Math.hypot(out[i]-out[i-3],out[i+1]-out[i-2],out[i+2]-out[i-1])
      const x=(out[i]-scalpOrigin[0])*1000,y=(out[i+1]-scalpOrigin[1])*1000,z=(out[i+2]-scalpOrigin[2])*1000
      const anchor=smooth(0,.047,arc),top=smooth(30,93,y),bottom=smooth(20,145,-y)
      const center=1-smooth(5,48,Math.abs(x))
      const ends=smooth(.24,1,(i-start)/(stride-3))*smooth(0,75,-y)
      const dx=x*.01*(width+(lower*bottom)+crests*top*(1-smooth(40,100,Math.abs(x))))
      const dy=top*(crown+part*center)-drop*ends
      const dz=Math.min(0,z)*depth*.01+front*smooth(18,86,z)*(1-bottom)+forward*ends
      for(const mm of [dx,dy,dz]){
        const value=Math.round(mm*100*anchor)
        if(!Number.isFinite(value)||Math.abs(value)>50000)throw Error('Reduce the size of this hair adjustment.')
        shift.push(value||0)
      }
    }
    if(shift.some((v,i)=>i&&v))hits.push([id,shift])
  }
  if(hits.length)return {op:'Shape',hits}
}

// Estimate a first pass from two registered front rectangles. Never move
// the head or translate roots to compensate for a misregistered photo.
export function boxFit(source,target,pixelsPerMM){
  const width=source.right-source.left+1,height=source.bottom-source.top+1
  const span=target.right-target.left+1
  if(!(pixelsPerMM>0&&Number.isFinite(pixelsPerMM)&&width>=20&&height>=20&&
       span>=20&&target.bottom-target.top>=20))throw Error('Draw a box around the whole hairstyle.')
  if(Math.abs(target.right+target.left-source.left-source.right)>.5*width)
    throw Error('Align the photo to the head before drawing the box.')
  const delta={width:100*(span/width-1),crown:(source.top-target.top)/pixelsPerMM,
    drop:(target.bottom-source.bottom)/pixelsPerMM}
  for(const [key,,min,max] of fitFields){
    if(Object.hasOwn(delta,key))delta[key]=Math.round(Math.max(min,Math.min(max,delta[key])))
  }
  return delta
}
