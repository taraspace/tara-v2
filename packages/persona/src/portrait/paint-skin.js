// Symmetric face chart in 512 units, with x measured outwards from the
// centreline. Each colour application uses its own falloff and shape.
import {smooth,sq} from './surface.js'

const strokes={
  // Centre x/y, width, length, slant, bend, taper, sustained pressure.
  Angled:   [107,229,52,74,-.47, .10,.13],
  Apple:    [ 96,261,58,79,-.23, .07,.01],
  LowSweep: [109,257,63,81,-.39, .32,.03],
  HighCurve:[124,194,37,86, .01,-.56,.08,.6]
}

function cheek(data,size,[cx,cy,width,length,slant,bend,taper,hold=0]){
  const pitch=512/size
  for(let j=0;j<size;j++){
    const t=((j+.5)*pitch-cy)/length
    if(Math.abs(t)>=1)continue
    // Vary pressure along the curve. The outer end tapers towards the temple.
    const x0=cx+length*(slant*t+bend*t*t/(1+t*t))
    const radius=width*(1+taper*t)
    const falloff=t*t*(1-hold+hold*t*t)
    const begin=Math.max(0,Math.floor((x0-radius)/pitch))
    const end=Math.min(size/2,Math.ceil((x0+radius)/pitch))
    const mid=j*size+size/2
    for(let i=begin;i<end;i++){
      const d=sq(((i+.5)*pitch-x0)/radius)+falloff
      if(d>=1)continue
      // Rounded pressure across the core, feathered out to clear skin.
      const weight=sq(1-d)*(1+.58*d)
      data[mid+i]=data[mid-i-1]=Math.round(weight*242)
    }
  }
}

function foundation(data,size){
  const pitch=512/size
  for(let j=0;j<size;j++){
    const y=(j+.5)*pitch
    const height=sq((y-243)/202)
    const crown=height+.085*smooth(144,30,y)
    const jaw=smooth(235,330,y)
    const width=166+29*jaw
    const mid=(j*size+size/2)*2
    for(let i=0;i<size/2;i++){
      const x=(i+.5)*pitch
      // Forehead, jaw and temples blend softly at the face boundary.
      const edge=sq(x/width)+crown
      let base=smooth(1.53,.47,edge)
      if(base<=0)break
      const ear=sq((x-184)/19)+sq((y-235)/52)
      base*=smooth(.37,2.05,ear)
      // Leave the vermilion, nostrils and lash roots visible.
      if(y>268&&y<332&&x<65){
        const bow=.7*Math.exp(-sq((x-13)/10))
        const mouth=sq(x/39)+sq((y-300)/(y<300?16+bow:18))
        base*=smooth(.61,1.62,mouth)
      }
      if(y>238&&y<274&&x<40){
        const nose=sq((x-20)/11)+sq((y-257)/9)
        base*=1-.85*Math.exp(-1.44*nose)
      }
      let concealer=0
      if(y>159&&y<260&&x<115){
        const u=(x-61)/30
        const lid=194+.9*u*u
        const socket=sq(Math.max(0,Math.abs(x-61)-19)/9)+sq((y-lid)/5.6)
        base*=1-.5*Math.exp(-socket)
        // Separate under-eye channel with a notch for the lower eyelid.
        const blend=sq((x-65)/49)+sq((y-204-u)/42)
        const lower=smooth(204,197,y+u*u*2)*smooth(31,22,Math.abs(x-63))
        concealer=sq(Math.max(0,1-blend))*(1-lower)*(1+.24*blend)
      }
      const right=mid+i*2,left=mid-i*2-2
      data[right]=data[left]=Math.round(base*255)
      data[right+1]=data[left+1]=Math.round(concealer*251)
    }
  }
}

export async function skinMask(id){
  const skin=id==='Foundation'
  if(!skin&&!Object.hasOwn(strokes,id))throw Error('Unknown skin makeup mask.')
  const size=skin?1024:2048,channels=skin?2:1
  const data=new Uint8Array(size*size*channels)
  if(skin)foundation(data,size)
  else cheek(data,size,strokes[id])
  return {data,size,channels}
}
