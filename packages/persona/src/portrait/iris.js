import {creatorEyesOn} from './creator-eyes.js'
import {bakeEye,eyeTile} from './eye-atlas.js'
import {Color,DataTexture,LinearFilter,LinearMipmapLinearFilter,SRGBColorSpace} from 'three'
import {defaults} from './complexion.js'
import {lerp,smooth,sat,random,TAU,bell} from './surface.js'

export const diameter=26.18
export const irisCentre=side=>[-.37*side,-1.18]
const size=eyeTile,pixels=size/diameter
const fields=new Map()

// Periodic value noise in turns and radius. Wrapping before hashing keeps
// the nasal seam invisible even where the fibres fork across it.
function noise(seed){
  const rand=random(seed),table=Float32Array.from({length:65536},()=>rand()*2-1)
  return (turn,count,r)=>{
    const x=turn*count,i=Math.floor(x),j=Math.floor(r)
    const u=smooth(0,1,x-i),v=smooth(0,1,r-j)
    const a=((i%count+count)%count)*317,b=((i+1)%count+count)%count*317
    const low=j*1571,high=low+1571
    return lerp(lerp(table[(low+a)&65535],table[(low+b)&65535],u),
                lerp(table[(high+a)&65535],table[(high+b)&65535],u),v)
  }
}

// A polar atlas, sampled from pupil margin to limbus. Local changes in
// angular phase bend fibres around dark clefts in the collarette.
const columns=1024,rows=160
function stroma(seed){
  const n=noise(seed),out=new Float32Array(columns*rows*9)
  for(let x=0;x<columns;x++){
    const a=x/columns
    const collar=.285+.089*n(a,22,5)+.064*n(a,52,1)+.03*n(a,127,4)
    const pigment=n(a,16,15)*.16+n(a,40,3)*.08
    for(let y=0;y<rows;y++){
      const r=y/(rows-1)
      const q=a+.004*n(a,17,r*3)+.0018*n(a,53,r*6)+.0007*n(a,116,r*9)
      const band=r-collar
      const cleft=smooth(.09,.76,n(q,66,r*7)+.18*n(q,183,r*19))
      const crypt=cleft*(.25+.75*bell(band/.21))
      const ridge=bell((band+.028*n(q,90,1))/.057)
      const bundles=n(q,89,r*4)+.5*n(q,163,r*6)
      const threads=n(q,318,r*6)+.56*n(q,478,r*11)+.36*n(q,380,r*25)
      // Increasing fractal detail beyond the original texture introduces
      // finer self-similar branching, with a periodic seam on each octave.
      const grain=n(q,56,r*5)+.56*n(q,112,r*10)+.31*n(q,224,r*20)+.18*n(q,448,r*40)
      const fine=n(a,641,r*88)
      const groove=smooth(.4,.72,r)*Math.pow(.5+.5*Math.cos(54*r+1.8*n(a,12,4)+n(a,60,r*3)),5)
      // Cache separate frequency bands so dragging never regenerates noise.
      const i=(y*columns+x)*9
      out[i]=.97+pigment+.24*ridge
      out[i+1]=sat(.42-.88*band+.26*n(q,31,r*3)+.14*bundles)
      out[i+2]=.44+.28*ridge
      out[i+3]=bundles
      out[i+4]=threads
      out[i+5]=fine
      out[i+6]=crypt
      out[i+7]=groove
      out[i+8]=grain
    }
  }
  return out
}

// Draw vessels in the fixed globe atlas. Each branch drifts smoothly,
// splitting into smaller tributaries. A broader, defocused layer sits
// underneath the more meandering surface capillaries.
function sclera(seed,cx,cy){
  const rand=random(seed),out=new Uint8Array(size*size*4)
  function stroke(x,y,width,strength,deep){
    const u=(x+cx)*pixels+size*.5-.5,v=(y+cy)*pixels+size*.5-.5
    const radius=width*pixels+(deep?1.22:.47)
    const extent=Math.ceil(radius*1.85)
    const left=Math.max(0,Math.floor(u)-extent),right=Math.min(size-1,Math.ceil(u)+extent)
    const top=Math.max(0,Math.floor(v)-extent),bottom=Math.min(size-1,Math.ceil(v)+extent)
    for(let j=top;j<=bottom;j++)for(let i=left;i<=right;i++){
      const k=(j*size+i)*4+Number(deep)
      const d2=((i-u)**2+(j-v)**2)/(radius*radius)
      out[k]=Math.max(out[k],Math.round(strength*Math.exp(-d2)))
    }
  }
  function grow(x,y,angle,width,limit,level,deep){
    const step=.032,phase=rand()*TAU,sway=deep ? .12 : .38
    const amplitude=deep?65:174
    let drift=0,fork=.48+rand(),heading=angle
    for(let d=0;d<limit;d+=step){
      const distance=Math.sqrt(x*x+y*y)
      if(distance<6.21||distance>14.5)break
      const fade=1-d/limit
      const taper=(.46+.54*fade)*smooth(0,.24,fade)
      const w=width*taper
      const alpha=amplitude*taper*Math.min(1,width/.025)
      stroke(x,y,w,alpha,deep)
      // Turn some of the narrow ends into short arcs by the limbus.
      if(!deep&&distance<6.75&&fade>.1){
        const sign=rand()<.5?-1:1
        for(let k=0;k<33;k++){
          heading+=sign*.085
          x+=Math.cos(heading)*.021;y+=Math.sin(heading)*.021
          stroke(x,y,w*.78,alpha*(1-k/33),false)
        }
        break
      }
      drift=.86*drift+(rand()-.5)*sway*.16
      heading+=drift+.075*(angle-heading)+sway*.043*Math.sin(7*d+phase)
      x+=step*Math.cos(heading);y+=step*Math.sin(heading)
      if(level&&d>fork&&fade>.19){
        grow(x,y,heading+(rand()<.5?-1:1)*(.29+.72*rand()),width*.62,
          (limit-d)*(.46+.6*rand()),level-1,deep)
        fork=d+.75+1.75*rand()
      }
    }
  }
  for(const deep of [true,false]){
    const count=deep?21:48
    for(let i=0;i<count;i++){
      const a=TAU*(i+rand())/count,r=11.75+rand()*1.75
      const width=deep ? .059+.031*rand() : .019+.024*rand()
      grow(r*Math.cos(a),r*Math.sin(a),a+Math.PI+(rand()-.5)*.61,width,4+rand()*5,deep?1:2,deep)
    }
  }
  return out
}

function template(side){
  if(fields.has(side))return fields.get(side)
  const seed=side<0?7891:80997
  const [cx,cy]=irisCentre(side),samples=[],vessels=[]
  const atlas=stroma(seed),base=sclera(seed,cx,cy),grain=random(seed)
  for(let y=0,k=0;y<size;y++)for(let x=0;x<size;x++,k+=4){
    const u=(x+.5)/pixels-diameter/2,v=(y+.5)/pixels-diameter/2
    const d=Math.sqrt((u-cx)**2+(v-cy)**2)
    const edge=smooth(6.4,13,d),red=base[k],deep=base[k+1],fine=grain()*5
    base[k]=205-31*edge+fine
    base[k+1]=200-49*edge+fine
    base[k+2]=199-44*edge+fine
    if(red||deep)vessels.push(k,red,deep,Math.round(d*100))
    base[k+3]=128
    if(d<8.3)samples.push(k,d,Math.floor((Math.atan2(v-cy,u-cx)/TAU+1)%1*columns))
  }
  const field={base,atlas,seed,vessels:new Uint32Array(vessels),samples:new Float32Array(samples)}
  fields.set(side,field)
  return field
}

const byte=x=>Math.round(Math.min(255,Math.max(0,x)))
export function irisEditor(side){
  const {base,atlas,seed,vessels,samples}=template(side)
  let pattern=atlas,patternSeed=0
  const data=base.slice()
  const map=new DataTexture(data,size,size)
  map.name='Iris stroma and sclera'
  map.colorSpace=SRGBColorSpace
  map.generateMipmaps=true
  map.magFilter=LinearFilter
  map.minFilter=LinearMipmapLinearFilter
  map.anisotropy=4
  let last,radius,detail
  function update(look){
    if(creatorEyesOn(look)){
      const eye=look.creatorEyes[side===1?'EyeLeft':'EyeRight']
      const id=JSON.stringify(eye)
      if(id===last)return radius
      if(!detail){
        detail=new DataTexture(new Uint8Array(size*size*4),size,size)
        detail.name='Iris normal and fibre orientation'
        detail.generateMipmaps=true;detail.magFilter=LinearFilter;detail.minFilter=LinearMipmapLinearFilter
      }
      if(bakeEye(eye,irisCentre(side),data,detail.image.data)){
        map.needsUpdate=true;detail.needsUpdate=true
        last=id
        return radius=6.04*eye.Cornea.Size/.165
      }
    }
    const {eyeColor=defaults.eyeColor,eyeIris=defaults.eyeIris,eyePupil=defaults.eyePupil,
      eyeRing=defaults.eyeRing,eyeVeins=defaults.eyeVeins,eyeVesselReach=defaults.eyeVesselReach,
      eyeFibres=50,eyeFractal=50,eyeCrypts=50,eyeFurrows=50,eyeRelief=50,eyeRotation=0,eyeSeed=0,
      eyeInnerColor='#c5843e',eyeInnerMix=0}=look
    const key=[eyeColor,eyeIris,eyePupil,eyeRing,eyeVeins,eyeVesselReach,eyeFibres,eyeFractal,eyeCrypts,
      eyeFurrows,eyeRelief,eyeRotation,eyeSeed,eyeInnerColor,eyeInnerMix].join('|')
    if(key===last)return radius
    last=key
    if(patternSeed!==eyeSeed){
      patternSeed=eyeSeed
      pattern=eyeSeed?stroma(seed+eyeSeed*7919):atlas
    }
    const turn=Math.round(columns*eyeRotation/360)
    const pigment=new Color(eyeInnerColor).getHex()
    const tint=new Color(eyeColor).getHex()
    const R=tint>>16,G=(tint>>8)&255,B=tint&255
    radius=6.04*(.774+.452*sat(eyeIris*.01))
    const pupil=.245+.43*sat(eyePupil*.01)
    const ring=sat(eyeRing*.01),veins=sat(eyeVeins*.01)
    // Keep a regular sRGB albedo map for GLB. Alpha carries relief for
    // the opaque studio shader and is ignored by opaque glTF materials.
    data.set(base)
    const reach=10.5-5.35*sat(eyeVesselReach*.01)
    for(let j=0;j<vessels.length;j+=4){
      const i=vessels[j],d=vessels[j+3]*.01
      const exposure=veins*smooth(reach-1,reach+1.65,d)
      const fine=vessels[j+1]*exposure,deep=vessels[j+2]*exposure
      data[i]=byte(base[i]-.12*fine-.43*deep)
      data[i+1]=byte(base[i+1]-.9*fine-.94*deep)
      data[i+2]=byte(base[i+2]-.66*fine-.52*deep)
    }
    for(let j=0;j<samples.length;j+=3){
      const i=samples[j],d=samples[j+1]/radius
      if(d>1.09)continue
      const r=sat((d-pupil)/(1-pupil)),y=r*(rows-1)
      const a=(((samples[j+2]+turn)%columns)+Math.floor(y)*columns)*9,b=r<1?a+columns*9:a
      const t=y-Math.floor(y)
      const amber=lerp(pattern[a+1],pattern[b+1],t)
      const bundles=lerp(pattern[a+3],pattern[b+3],t)*eyeFibres*.02
      const grain=lerp(pattern[a+8],pattern[b+8],t)*Math.max(0,eyeFractal*.02-1)
      const threads=lerp(pattern[a+4],pattern[b+4],t)*eyeFractal*.02+grain
      const fine=lerp(pattern[a+5],pattern[b+5],t)*eyeFractal*.02
      const crypt=lerp(pattern[a+6],pattern[b+6],t)*eyeCrypts*.02
      const groove=lerp(pattern[a+7],pattern[b+7],t)*eyeFurrows*.02
      const light=Math.max(.23,lerp(pattern[a],pattern[b],t)+.19*bundles+.155*threads+.07*fine-.46*crypt-.17*groove)
      const relief=sat(lerp(pattern[a+2],pattern[b+2],t)+.32*threads+.21*bundles-.5*crypt)
      const mix=eyeInnerMix*.01*smooth(.65,.06,r-.32*amber)
      const inner=smooth(pupil-.012,pupil+.022,d)
      const outer=1-smooth(.966,1.072,d)
      const rim=smooth(.94-.24*ring,.987,d)*(.29+.55*ring)
      const lum=light*(1-.38*bell(r/.086))*(1-rim)
      data[i]=byte(lerp(data[i],lerp(12,lum*(lerp(R,pigment>>16,mix)*.89+9+amber*26)+rim*21,inner),outer))
      data[i+1]=byte(lerp(data[i+1],lerp(9,lum*(lerp(G,(pigment>>8)&255,mix)*.88+11+amber*9)+rim*24,inner),outer))
      data[i+2]=byte(lerp(data[i+2],lerp(13,lum*(lerp(B,pigment&255,mix)*.85+17-amber*B*.28)+rim*28,inner),outer))
      data[i+3]=byte(128+245*eyeRelief*.02*(relief-.5)*inner*outer)
    }
    map.needsUpdate=true
    return radius
  }
  return {map,update,get normal(){return detail}}
}
