import {Vector3} from 'three'
import {waistHeight} from './pattern-fit.js'
import {shoulderHeight} from './jacket-builder.js'

const mix=(a,b,t)=>a+(b-a)*t
const clamp=x=>Math.min(1,Math.max(0,x))
const smooth=x=>{const t=clamp(x);return t*t*(3-2*t)}

// Tailor's block, in mm above the natural waist. Each cross-section sets
// the half-width, front and back extents, and depth of the side seam.
// The front bridges the sternum like interfaced suiting fabric.
const sections=[
  [-100,157,150,-53,43],
  [0,132,150,-49,43],
  [34,130,151,-56,39],
  [67,134,152,-62,37],
  [92,139,157,-66,35],
  [124,145,169,-72,31],
  [150,152,171,-78,28],
  [169,160,166,-81,23],
  [192,171,157,-85,17],
  [217,175,138,-87,10],
  [242,177,115,-88,6],
  [265,184,98,-86,4],
  [283,188,83,-82,3],
  [300,190,65,-77,2],
  [319,190,56,-68,2],
  [340,190,53,-52,3]
]
function at(h,k){
  const i=Math.max(0,Math.min(sections.length-2,sections.findLastIndex(row=>row[0]<=h)))
  const a=sections[i],b=sections[i+1],p=sections[i-1]||a,q=sections[i+2]||b
  const span=b[0]-a[0],t=clamp((h-a[0])/span)
  const m0=(b[k]-p[k])/(b[0]-p[0]),m1=(q[k]-a[k])/(q[0]-a[0])
  return mix(a[k],b[k],smooth(t))+span*t*(1-t)*mix(m0,-m1,t)
}

// A raised stitched edge has a shaded side of its own. Use a small round
// section so its silhouette is visible from below and in profile.
function cord(builder,points,radius){
  const count=6
  let prior,along=0
  const p=points.map(x=>new Vector3(...x))
  const tangent=new Vector3(),n=new Vector3(),v=new Vector3(),q=new Vector3()
  for(let i=0;i<p.length;i++){
    const row=[]
    tangent.subVectors(p[i+1]||p[i],p[i-1]||p[i]).normalize()
    n.set(0,0,1)
    n.addScaledVector(tangent,-n.dot(tangent)).normalize()
    v.crossVectors(tangent,n).normalize()
    if(i)along+=p[i].distanceTo(p[i-1])
    for(let j=0;j<count;j++){
      const angle=j*2*Math.PI/count
      q.copy(p[i]).addScaledVector(n,radius*Math.cos(angle)).addScaledVector(v,radius*Math.sin(angle))
      row.push(builder.vertex('seams',q,angle*radius,along))
    }
    if(prior)for(let j=0;j<count;j++){
      const k=(j+1)%count
      builder.quad(prior[j],prior[k],row[k],row[j])
    }
    prior=row
  }
}

export function jacketBody(builder,body,frame,item){
  const {fit={}}=item.regions.whole
  const joint=name=>new Vector3().fromArray(frame.joints,3*body.jointNames.indexOf(name))
  const neck=joint('neck_01'),arm=joint('upperarm_l'),right=joint('upperarm_r')
  const waist=builder.waist=waistHeight(frame)
  const scale=builder.scale=(neck.y-waist)/.328,mm=scale*.001
  const ease=Math.max(-.05,Math.min(.30,(fit.ease||0)*.01))
  const extra=Math.max(-2,Math.min(17,(fit.offset??5)-5)+ease*95)
  const length=Math.max(-46,Math.min(62,(100-(fit.length??100))*3.07))
  const size=Math.abs(arm.x-neck.x)/mm
  const shoulder=shoulderHeight(body,frame,waist,mm)+5+.4*extra
  const shift=neck.z/mm-7
  const cx=neck.x
  const X=x=>cx+mm*x,Y=h=>waist+mm*h
  const top=(x,back)=>{
    const d=Math.abs(x)
    if(d<=57)return back?335-2*(d/57)**2:280+53*(1-Math.sqrt(Math.max(0,1-(d/57)**2)))
    const t=clamp((d-57)/(size-57))
    return mix(333,shoulder,t*(1.21-.21*t))
  }
  const allowance=h=>extra*(1-.79*smooth((h-110)/54))
  const width=h=>at(h,1)+allowance(h)
  const side=t=>mix(width(169),size,t)-11*Math.sin(t*Math.PI)
  const hem=(x,back)=>length+(back?24+6*clamp(Math.abs(x)/120):5+25*clamp((Math.abs(x)-36)/84))
  function overlap(h){
    const t=clamp((h-length-5)/(222-length))
    return -36+149*t-48*t*t
  }
  const inside=h=>mix(36,-20,clamp((h-length-5)/78))
  const face=(x,h,back,outer=true)=>{
    const d=Math.abs(x),r=clamp(d/width(h))
    // Align the seam to each deltoid before rounding the sleeve head.
    const axis=x<0?right:arm
    const center=mix(at(h,4)+shift,axis.z/mm,smooth((h-207)/84)*smooth((d-90)/66))
    const tip=at(h,back?3:2)+shift+(back?-1:1)*allowance(h)
    const power=back?2.8:2.25+1.65*smooth((h-60)/65)*(1-smooth((h-182)/69))
    const neckArc=d<57?Math.sqrt(Math.max(0,1-(d/57)**2)):0
    const cap=Math.sqrt(clamp((top(x,back)-h)/32+neckArc**2))
    const depth=Math.sqrt(1-Math.pow(r,power))*cap
    const lap=!back&&outer?3.8*smooth((100-x)/38)*smooth((146-d)/40)*smooth((268-h)/30):0
    const shoulderEase=back?0:smooth((h-266)/34)*(8+16*smooth((d-107)/47))*cap
    return center+(tip-center)*depth+lap+shoulderEase
  }
  const point=(x,h,back,outer=true)=>[X(x),Y(h),mm*face(x,h,back,outer)]
  builder.hem=(x,back=false)=>Y(hem((x-cx)/mm,back))
  builder.neckY=(x,back=false)=>Y(top((x-cx)/mm,back))
  builder.surface=(x,y,back=false)=>{
    const d=(x-cx)/mm,h=(y-waist)/mm
    return mm*face(d,h,back,d<=overlap(h))
  }
  builder.armhole=(sign,t,back=false)=>point(sign*side(t),mix(169,shoulder,t),back)
  const cols=36,rows=44
  for(const back of [false,true])for(const sign of [-1,1]){
    const outer=sign<0
    function panel(u,v){
      const t=clamp((v-.5)*2)
      const h=mix(5+length,169,clamp(v*2))+t*(shoulder-169)
      const bound=v<=.5?width(h):side(t)
      const inner=back?0:mix(outer?overlap(h):inside(h),0,smooth((h-232)/49))
      const s=mix(Math.sin(u*Math.PI*.5),u,smooth(t*3))
      let x=mix(inner,sign*bound,s)
      const y=v<=.5?mix(hem(x,back),169,v*2):mix(169,top(x,back),t)
      if(v<=.5)x=mix(inner,sign*width(y),s)
      return point(x,y,back,outer)
    }
    const seam=[],border=[],band=[],dart=[]
    let prior
    for(let j=0;j<=rows;j++){
      const v=j/rows,row=[]
      let previous,uMetres
      for(let i=0;i<=cols;i++){
        const u=i/cols,p=panel(u,v)
        if(!i&&(outer?(back||p[1]<Y(218)):(!back&&p[1]<Y(length+74))))seam.push(p)
        if(!j)border.push(p)
        // Measure across the wrap so the weave does not flatten to
        // horizontal bands at the side seam.
        if(!i)uMetres=p[0]
        else uMetres+=sign*Math.hypot(p[0]-previous[0],p[2]-previous[2])
        previous=p
        row.push(builder.vertex('bodice',p,uMetres,p[1]-waist))
        if(i&&j){
          const a=prior[i-1],b=prior[i],c=row[i],d=row[i-1]
          if(back===outer)builder.quad(a,b,c,d)
          else builder.quad(a,d,c,b)
        }
      }
      prior=row
    }
    for(let i=0;i<=cols;i++){
      const p=panel(i/cols,0)
      const x=(p[0]-cx)/mm
      const s=32/(169-hem(x,back))
      band.push(panel(i/cols,s*.5))
    }
    for(let i=0;i<=44;i++){
      const t=i/44,h=mix(hem(86,back)+33,245,t)
      const x=sign*(84+15*t+50*t**6)
      dart.push(point(x,h,back,outer))
    }
    if(seam.length)cord(builder,seam,mm*(back?.8:outer?1.55:1.18))
    cord(builder,border,mm*1.25)
    cord(builder,band,mm*1.48)
    cord(builder,dart,mm*.84)
  }
  // The shaping seam sweeps from the lower dart to the lapel. It is sewn
  // on the overlapping front and stays separate from its bound edge.
  const sweep=[]
  for(let i=0;i<=48;i++){
    const t=i/48,h=mix(hem(-84,false)+32,211,t)
    const x=-84+163*t-33*t*t
    sweep.push(point(x,h,false))
  }
  cord(builder,sweep,mm*.76)
}
