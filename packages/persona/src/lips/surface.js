// A normalized chart is a temporary input to material estimation. Only the
// four scalar channels and two artist-editable colors enter the document.
import {registerChart} from './registration.js'
import {packLipMap,unpackLipMap,lipMapWidth as W,lipMapHeight as H} from './map.js'

const band=H/2,N=W*H
const clamp=(v,l=0,h=1)=>Math.min(h,Math.max(l,v))
const byte=v=>Math.round(clamp(v,0,255))
const hex=rgb=>'#'+rgb.map(x=>byte(x).toString(16).padStart(2,'0')).join('')
const ramp=v=>clamp(v)**2*(3-2*clamp(v))
const fields=['upper','innerUpper','innerLower','lower']
const median=xs=>xs.sort((a,b)=>a-b)[xs.length>>1]

// Interpolate inside each lip independently. Bilinear sources use their own
// contour heights so even a sloping edge cannot pull teeth into the chart.
function curveAt(points,x){
  for(let j=1;j<points.length;j++){
    const [a,b]=points[j-1],[c,d]=points[j]
    if(x<=c&&c>a)return b+(d-b)*clamp((x-a)/(c-a))
  }
  return points.at(-1)[1]
}
export function unwrapLips({data,width,height},trace){
  const curves=fields.map(name=>trace[name])
  for(const curve of curves){
    if(!Array.isArray(curve)||curve.length<2||curve.some(([x,y],i)=>
      !Number.isFinite(x+y)||i&&x<curve[i-1][0]))throw Error('Check the order of the lip marks.')
  }
  const left=Math.max(0,...curves.map(line=>line[0][0]))
  const right=Math.min(width-1,...curves.map(line=>line.at(-1)[0]))
  if(right-left<24)throw Error('Choose a larger mouth crop for surface detail.')
  const chart=new Uint8ClampedArray(N*4)
  const colors=[]
  for(let side=0;side<2;side++){
    const rgb=[[],[],[]],base=side*N/2
    for(let x=0;x<W;x++){
      const u=left+(x+.5)/W*(right-left)
      const a=Math.floor(u),f=u-a
      const bounds=[a,a+1].map(col=>curves.map(line=>curveAt(line,col)))
      // Erode the rim and the seam by at least one source pixel. Near
      // collapsed corners fill with that lip's own median instead of skin.
      const ranges=bounds.map(([top,hi,lo,bottom])=>{
        const start=side?Math.max(lo,hi):top,end=side?bottom:Math.min(hi,lo)
        const margin=Math.max(1,(end-start)*.045)
        return [start+margin,end-margin]
      })
      if(ranges.some(([s,e])=>s<0||e>=height||e<=s))continue
      for(let y=0;y<band;y++){
        const i=4*(base+y*W+x)
        let valid=true
        for(let j=0;j<2;j++){
          const [s,e]=ranges[j],v=s+(e-s)*(y+.5)/band,b=Math.floor(v)
          const k=4*(b*width+a+j),q=k+4*width
          if(data[k+3]<248||data[q+3]<248){valid=false;break}
          for(let c=0;c<3;c++){
            const value=data[k+c]+(v-b)*(data[q+c]-data[k+c])
            chart[i+c]=j?chart[i+c]+f*(value-chart[i+c]):value
          }
        }
        if(!valid)continue
        chart[i+3]=255
        if(x%3===0&&y%3===0&&y>16&&y<108&&x>72&&x<W-72)
          for(let c=0;c<3;c++)rgb[c].push(chart[i+c])
      }
    }
    if(rgb[0].length<320)throw Error('Check the inner and outer edges. Both lips need visible surface.')
    const color=rgb.map(median)
    colors.push(color)
    const fill=[...color,255]
    for(let i=4*base;i<4*(base+N/2);i+=4){
      // When a visible tooth or aperture falls just inside the estimated
      // contact edge, replace it instead of transferring a bright/dark band.
      const v=(Math.floor(i/(4*W))%band+.5)/band
      const nearContact=(side?v:1-v)<.2
      const neutral=chart[i]-chart[i+1]<.3*(color[0]-color[1])
      if(!chart[i+3]||nearContact&&(chart[i]<.38*color[0]||neutral&&chart[i+1]>color[1]+20))
        chart.set(fill,i)
    }
  }
  return {chart,colors}
}

// Bounded box filters never cross the upper/lower contact. A small and a
// wider kernel separate grooves from incident light and larger bulges.
function blur(src,r){
  const tmp=new Float32Array(N),dst=new Float32Array(N)
  for(let y=0;y<H;y++){
    let sum=0
    for(let x=-r;x<W;x++){
      if(x+r<W)sum+=src[y*W+x+r]
      if(x>r)sum-=src[y*W+x-r-1]
      if(x>=0)tmp[y*W+x]=sum/(1+Math.min(x,r)+Math.min(W-x-1,r))
    }
  }
  for(let x=0;x<W;x++)for(const start of [x,x+N/2]){
    let sum=0
    for(let y=-r;y<band;y++){
      if(y+r<band)sum+=tmp[start+(y+r)*W]
      if(y>r)sum-=tmp[start+(y-r-1)*W]
      if(y>=0)dst[start+y*W]=sum/(1+Math.min(y,r)+Math.min(band-y-1,r))
    }
  }
  return dst
}
function mask(i){
  const x=i%W,y=Math.floor(i/W)%band
  return ramp(Math.min(x,W-1-x)/64)*ramp(Math.min(y,band-1-y)/15)
}
// The corner-to-corner width is the reference unit, independent of
// camera roll. Open or thick lips expose far more of the folded surface.
export function surfaceExposure(trace){
  const a=trace.upper[0],b=trace.upper.at(-1),w=b[0]-a[0],h=b[1]-a[1]
  const thickness=[],gaps=[]
  for(let i=1;i<trace.upper.length-1;i++){
    const t=i/(trace.upper.length-1)
    if(t<.25||t>.75)continue
    const span=(u,v)=>((v[1]-u[1])*w-(v[0]-u[0])*h)/(w*w+h*h)
    thickness.push(span(trace.innerLower[i],trace.lower[i]))
    gaps.push(span(trace.innerUpper[i],trace.innerLower[i]))
  }
  if(!thickness.length)return 0
  return Math.max(ramp((median(thickness)-.16)/.1),.74*ramp(median(gaps)/.09))
}

export function estimateSurface({chart,colors},exposure=0){
  const L=new Float32Array(N),red=new Float32Array(N)
  for(let i=0;i<N;i++){
    const k=4*i,r=chart[k],g=chart[k+1],b=chart[k+2]
    L[i]=Math.log(12+.23*r+.65*g+.12*b)
    red[i]=Math.log((r+20)/(g+20))
  }
  const local=blur(L,4),ambient=blur(L,16),chroma=blur(red,12)
  const matte=new Float32Array(N),shine=new Float32Array(N),bytes=new Uint8Array(4*N)
  let gloss=0
  for(let i=0;i<N;i++){
    // Bright, locally desaturated excursions are wetness evidence. Remove
    // them before estimating height and never paint them into pigment.
    const d=L[i]-ambient[i],hue=red[i]-chroma[i]
    const wet=shine[i]=ramp((d-.015)/.18)*ramp((.025-hue)/.09)
    gloss+=wet*mask(i)
    matte[i]=L[i]-wet*Math.max(0,d)
    bytes[4*i+1]=byte(128+mask(i)*(1-wet)*87*Math.tanh(5*hue))
  }
  const fine=blur(matte,1),near=blur(matte,5),broad=blur(matte,13),oil=blur(shine,3)
  let peak=0
  for(let i=0;i<N;i++){
    const w=mask(i),k=i*4
    // A coherent trough should survive diffuse lighting. Compare across
    // the local fold rather than letting the vertical rim gradient dominate.
    const x=i%W
    const across=x>=10&&x<W-10 ? .5*(fine[i-9]+fine[i+9]) : fine[i]
    let relief=.64*(fine[i]-near[i])+.36*(fine[i]-broad[i])+
      exposure*.22*(fine[i]-across)
    // A glossy patch can show a strong intensity edge without a crease.
    // Suppress the paired false ridge around these isolated highlights.
    relief*=1-exposure*.89*clamp(2.5*oil[i])
    if(exposure>0){
      const hue=red[i]-chroma[i]
      bytes[k+1]=byte(bytes[k+1]+w*(1-shine[i])*exposure*48*Math.tanh(6*hue))
    }
    bytes[k]=byte(128+w*102*Math.tanh(11*relief))
    bytes[k+2]=byte(128+w*(55*Math.tanh(16*Math.abs(L[i]-local[i]))-100*oil[i]))
    bytes[k+3]=byte(w*255*oil[i])
    peak=Math.max(peak,w*oil[i])
  }
  // A noisy matte surface may have many small excursions. Raise global
  // gloss only when the peaks also survive neighborhood averaging.
  const polish=clamp(gloss/N*40)*(.2+.8*ramp((peak-.65)/.35))
  return {
    lipMap:packLipMap(bytes,'photo'),lipMapStrength:100,
    lipColor:hex(colors[0]),lipLowerColor:hex(colors[1]),lipLowerMix:100,
    lipTint:81,lipGradient:8,lipGloss:Math.round(22+58*polish),
    lipDefinition:Math.round(55*exposure),lipScattering:Math.round(100*exposure),
    lipFeather:Math.round(13-11*exposure),lipCorners:16,lipFine:83,lipBounce:87,lipDepth:4
  }
}

// Generate only the missing relief. Preserve the observed pigment, finish
// and low frequencies. Reject a photograph, cutout, flat plate or empty band.
export function addGeneratedHeight(look,rgba){
  if(rgba.length!==4*N)throw Error('Expected a 512 × 256 lip height chart.')
  const values=new Float32Array(N)
  for(let side=0;side<2;side++){
    let tint=0,clipped=0,total=0
    for(let i=side*N/2;i<(side+1)*N/2;i++){
      const k=4*i,r=rgba[k],g=rgba[k+1],b=rgba[k+2]
      const v=values[i]=(r+g+b)/3
      total+=v
      tint+=Math.max(r,g,b)-Math.min(r,g,b)
      if(v>247||v<8||rgba[k+3]<240)clipped++
    }
    if(tint>4*N||clipped>.025*N||Math.abs(total*2/N-128)>52)
      throw Error('Expected two opaque grayscale lip bands with a mid-gray base.')
  }
  const fine=blur(values,1),broad=blur(values,7)
  const bytes=unpackLipMap(look.lipMap).bytes.slice()
  for(let side=0;side<2;side++){
    const start=side*N/2
    let energy=0
    for(let i=start;i<start+N/2;i++)energy+=Math.abs(fine[i]-broad[i])*mask(i)
    const contrast=energy*2/N
    if(contrast<.65||contrast>33)throw Error('Generated relief lacks usable detail. Keep the local surface or try another generation.')
    for(let i=start;i<start+N/2;i++){
      const k=i*4,signal=(fine[i]-broad[i])/Math.max(6,contrast*2)
      const confidence=clamp(Math.abs(bytes[k]-128)/70)
      bytes[k]=byte(bytes[k]+(1-.75*confidence)*mask(i)*64*Math.tanh(signal))
    }
  }
  return {...look,lipMap:packLipMap(bytes,'generated')}
}

function canvas(width,height){
  const c=document.createElement('canvas')
  c.width=width;c.height=height
  const g=c.getContext('2d',{willReadFrequently:true})
  if(!g)throw Error('Unable to allocate the lip texture.')
  return g
}
export async function captureLips(image,trace,projection){
  await image.decode?.()
  const w=image.naturalWidth||image.width,h=image.naturalHeight||image.height
  const vertices=fields.flatMap(key=>trace[key])
  const xs=vertices.map(p=>p[0]),ys=vertices.map(p=>p[1])
  const x=Math.max(0,Math.floor(Math.min(...xs))-2),y=Math.max(0,Math.floor(Math.min(...ys))-2)
  const width=Math.min(w-x,Math.ceil(Math.max(...xs))+3-x),height=Math.min(h-y,Math.ceil(Math.max(...ys))+3-y)
  if(!(width>0&&height>0&&width*height<=16000000))throw Error('Choose a closer mouth crop.')
  const src=canvas(width,height)
  src.drawImage(image,-x,-y)
  const local=Object.fromEntries(fields.map(key=>[key,trace[key].map(([u,v])=>[u-x,v-y])]))
  const result=unwrapLips(src.getImageData(0,0,width,height),local)
  const exposure=surfaceExposure(trace)
  if(exposure>0&&projection){
    const {body,positions,view}=projection
    result.chart=registerChart(result.chart,body,positions,view)
  }
  const g=canvas(W,H)
  g.putImageData(new ImageData(result.chart,W,H),0,0)
  const look=estimateSurface(result,exposure)
  // Avoid turning a few enlarged pixels into high relief on small crops.
  if(exposure>0)look.lipFine=Math.round(83-42*exposure*ramp((225-width)/95))
  return {look,chart:g.canvas.toDataURL('image/png')}
}
export async function blendGenerated(look,imageURL){
  if(typeof imageURL!=='string'||imageURL.length>26e6||!/^data:image\/(png|jpeg|webp);base64,/.test(imageURL))
    throw Error('Expected a generated lip image.')
  const image=new Image()
  image.src=imageURL
  await image.decode()
  const {naturalWidth:w,naturalHeight:h}=image
  if(w<256||h<128||w*h>16000000||Math.abs(w/h-2)>.05)throw Error('Expected a 2:1 lip texture.')
  const g=canvas(W,H)
  g.drawImage(image,0,0,W,H)
  return addGeneratedHeight(look,g.getImageData(0,0,W,H).data)
}
