import {Vector3,Quaternion} from 'three'
import {clamp,smooth} from '../math/mesh.js'
import {fingers} from './controls.js'

// The two charts are built once from each installed rig. All distances
// below are millimetres on its rest surface, independent of the camera.
const charts=new WeakMap()
const bell=x=>Math.exp(-x*x)
const dot=(a,b,n)=>(a.x-b.x)*n.x+(a.y-b.y)*n.y+(a.z-b.z)*n.z
export function handFrame(body,side){
  const sign=side==='left'?1:-1
  const id=name=>body.jointNames.indexOf(name+(sign>0?'_l':'_r'))
  const p=name=>new Vector3().fromArray(body.jointBase,3*id(name)).multiplyScalar(10)
  const wrist=p('hand'),index=p('index_01'),little=p('pinky_01')
  const mid=index.clone().lerp(little,.5)
  const across=little.clone().sub(index).normalize()
  const forward=mid.clone().sub(wrist).normalize()
  const up=forward.clone().cross(across).normalize().multiplyScalar(sign)
  across.crossVectors(up,forward).multiplyScalar(sign)
  const xScale=60/dot(little,index,across),yScale=75/dot(mid,wrist,forward)
  const v=new Vector3()
  const chart=point=>{
    v.subVectors(point,wrist)
    return [xScale*v.dot(across),yScale*v.dot(forward),v.dot(up)]
  }
  const ray=fingers.map((name,i)=>{
    const thumb=i===0
    const joints=[1,2,3].map(k=>p(name+'_0'+k))
    const [base,middle,tip]=joints
    const q=new Quaternion().fromArray(body.jointRotation,4*id(name+'_03')).normalize()
    const pad=new Vector3(0,-sign,0).applyQuaternion(q)
    const axis=new Vector3(sign,0,0).applyQuaternion(q)
    const tangent=tip.clone().sub(thumb?middle:base).normalize()
    const lateral=tangent.clone().cross(pad).normalize()
    const top=lateral.clone().cross(tangent).normalize()
    const [x,y]=chart(base)
    return {base,middle,tip,thumb,tangent,top,lateral,axis,pad,x,y}
  })
  return {ray,chart,wrist,forward,across,up}
}

// Extensor routes fan out from the wrist to the individual joint centers.
// Use independent emergence lengths to avoid a repeated comb of ridges.
function backProfile(x,y,z,rays){
  const dorsal=smooth(-1.5,10,z+.003*x*x)*smooth(49,30,Math.abs(x))
  let tendon=0,contour=0,mcp=0,owner=0,cap=0,shoulder=0,radial=0,sheen=0
  let blanch=0,peak=0,outerHead=0,cleft=0,webTip=0
  for(let k=1;k<rays.length;k++){
    const joint=rays[k],t=clamp(y/joint.y,0,1)
    const dx=x-joint.x,dy=y-joint.y
    const axis=joint.x*(.38+.62*t)+1.65*Math.sin(t*Math.PI+.4*k)*(1-t)
    const center=x-axis
    const radius=4.8-1.55*t+.35*Math.sin(k*2.)
    const strength=smooth(-18+8*k,36+4*k,y)*smooth(19,-8,dy)*bell(center/radius)*dorsal
    if(strength>tendon){tendon=strength;owner=k}
    if(Math.abs(dy)>48||Math.abs(dx)>42)continue
    const width=k===4?7.5:9.3
    const mound=bell(dx/(width*1.27))*bell((dy-3)/13)*dorsal
    const crown=bell(dx/4.5)*bell((dy-3.1)/2.4)*dorsal
    const flank=bell((Math.abs(dx)-4)/3)*bell((dy-1)/7)*dorsal
    const head=bell(dx/width)*bell((dy-4.5)/10.4)*dorsal
    const crest=bell((dx+1.6)/3.45)*bell((dy-1)/2.9)*dorsal
    // The rounded metacarpal head sits just beyond the joint center.
    // Spread the tendon into a broad hood here. Its narrow continuation
    // over the joint is most prominent on the index and middle fingers.
    const outer=smooth(1,4,k),inner=1-smooth(1,3,k)
    contour+=mound*(.8-.16*outer)+crown*(.73-.11*smooth(2,4,k))+.12*flank
      -.22*bell((Math.abs(dx)-10)/4.7)*bell((dy+3)/11)*dorsal
    const flush=bell(dx/(width*1.11))*bell((dy-2)/11.6)*(.46+.54*dorsal)
    mcp=Math.max(mcp,flush*(1-.35*mound)+.35*(mound-outer*head))
    blanch=Math.max(blanch,crest*(.23+.77*inner))
    peak=Math.max(peak,crest)
    outerHead=Math.max(outerHead,outer*head)
    cap=Math.max(cap,crown*(.4+.6*inner))
    shoulder=Math.max(shoulder,mound)
    radial=Math.max(radial,head*(k===1?1:k===2?.22:0))
    sheen+=head*(.35-.12*outer-.15*inner)-(.33+.32*outer)*mound-.11*crown-.15*crest
    if(k===rays.length-1)continue
    // Across each intermetacarpal space the broadly supported surface
    // gives way to a thinner, more vascular web at the finger roots.
    const next=rays[k+1]
    const a=x-.5*(joint.x+next.x),b=y-.5*(joint.y+next.y)
    const top=z+.002*x*x
    const bridge=bell(a/7)*bell((b-15)/14.5)
    const edge=bell(a/3.4)*bell((b-18)/6.8)*smooth(-5,4,top)
    // Only the back of the hand can carry this lift. In the deep cleft
    // the two sidewall normals oppose one another, even in an open hand.
    contour+=.67*bridge*smooth(5,12,top)
    cleft+=bridge*smooth(-4,8,top)*(1+.2*inner)
    webTip+=edge
  }
  tendon*=1-.34*smooth(46,74,y)
  // The metacarpal bed lies between the wrist and the knuckle row. Vary
  // its flush separately from the hands' overall complexion. Bow the
  // vascular network as a whole, leaving the wrist and tributaries fixed.
  const middle=rays[2]
  const back=dorsal*smooth(-12,24,y)*smooth(70,48,y)*
    bell((x-middle.x*(.5+.5*clamp(y/middle.y,0,1)))/17)
  const sweep=bell((y-42)/18)*smooth(0,12,y)*smooth(76,58,y)
  return {mcp,cap,blanch,peak,shoulder,radial,outerHead,sheen,cleft,webTip,
    tendon,contour,owner,back,sweep,dorsal:dorsal*smooth(84,56,y)}
}

// Two sides of the first web. Measure the aperture farther out, between
// the thumb shaft and the flank of the index, to avoid the shared seam.
function firstWeb(chart,rays){
  const [tx,ty,tz]=chart(rays[0].middle),[ix,iy,iz]=chart(rays[1].base)
  const dx=ix-tx,dy=iy-ty,dz=iz-tz
  if(Math.min(dx,dy,dz)<2)return null
  const probe=(x,y,z)=>({x,y,z,distance:Infinity})
  const thumb=probe(tx-.14*dx,ty+.72*dy,tz)
  const index=probe(ix-.63*dx,iy+.14*dy,iz-.12*dz)
  function nearest(probe,p,z){
    const dist=(p.x-probe.x)**2+(p.y-probe.y)**2+(z-probe.z)**2
    if(dist<probe.distance){probe.k=p.k;probe.distance=dist}
  }
  function sample(p,z){
    const {x,y}=p,f=(y-ty)/dy
    if(x>ix+dx||f< -1.7||f>2)return
    nearest(thumb,p,z)
    nearest(index,p,z)
    const wall=bell((x-tx-dx*(.37+.66*f))/4.2)*bell((z-iz+dz*(.8-.19*f))/14)*bell((f-.34)/.86)
    const rim=bell((x-ix+.85*dx)/4.2)*bell((z-iz+.25*dz)/8)*bell((f-.74)/.41)
    if(wall+rim>.002){p.wall=wall;p.rim=rim}
  }
  return {thumb,index,sample}
}

function fingerProfile(p,ray){
  const {base,middle,tip,thumb,tangent,top,lateral,axis,pad}=ray
  const hinge=dot(p,middle,tangent),end=dot(p,tip,tangent),u=dot(p,tip,lateral)
  const index=thumb?middle:base
  const above=dot(p,index,top),height=dot(p,tip,pad)
  const dorsal=smooth(-2.4,5.4,above)
  const exposed=.45+.55*dorsal
  const shoulder=smooth(1.2,6.2,Math.abs(u))
  // Keep the flush close to the first bend. Broaden it above the last
  // joint so the intervening shaft still reads as a single plane.
  const pip=bell((hinge-1.05)/(thumb?10.7:5.9))*exposed*(.85+.25*shoulder)
  const dip=bell(end/(thumb?6.8:8.4))*(.52+.48*smooth(-3,4,height))*(.93+.11*shoulder)
  const n=dot(p,tip,axis)
  const cap=smooth(2,21,n)
  // Reverse the distal coordinate to keep the interpolant continuous.
  // Switching signed distances at mid-shaft would draw a spurious fold.
  const arc=.01*u*u-.035*u
  const line=Math.min(hinge+arc,-end-arc)
  const crease=bell(line/5.2)*dorsal
  const hood=bell(u/7.7)*dorsal
  const ridge=hood*(thumb?.65*bell((hinge+1.2)/8.4):bell((hinge+1.45)/5.4))
  // A short, steep second lobe casts a dark cuff across a bent finger.
  // Carry the tendon along the middle phalanx and fade before the matrix.
  const slope=thumb?bell((end+4.5)/6.25)*smooth(1,-3.5,end):bell((end+7.45)/11.5)*smooth(2,-2.5,end)
  const distal=smooth(-.5,4.8,height)*bell(u/6.5)*slope
  const profile={pip,dip,tip:cap,crease,line,ridge,distal}
  if(thumb){
    // The fleshy side of the thumb wraps farther around the free edge
    // than the flat nail bed. Follow that surface through opposition.
    const span=smooth(-16,-4,n),back=smooth(-4,4,height)
    profile.pulp=span*.29+cap*(1.4-.65*back)
    profile.thumbEnd=span*(1+.84*cap)
    profile.thumbSide=span*(smooth(-2,5,Math.abs(u))-.8*(1-back))
    // Across the IP joint the broad tendon faces the nail, while the
    // softer pad wraps around both flanks. Work in the thumb's own frame
    // so the transition follows opposition and flexion.
    const flank=smooth(0,8,Math.abs(u))
    const pad=bell((height-1.3)/5)*flank
    const bed=bell((end+20)/25)*smooth(13,0,n)
    const palm=smooth(3,-4,height),face=smooth(.4,7.4,above)
    const shaft=smooth(-39,-27,n)*smooth(15,6,n)
    profile.padLight=bed*(.62*pad-.18*face)+.31*palm*bell((end+9)/17)
      -.19*face*bell((end-1)/9.5)
    profile.padColor=palm*bell((end+9)/12)-.21*pad*bell((end+7)/21)
    profile.padDensity=shaft*smooth(1,6,above)*smooth(10,1,Math.abs(u))
  }
  return profile
}

function build(body,side){
  const {anchor,offsets,jointIds,weights,triangles}=body
  const tag=side==='left'?'_l':'_r'
  const ids=body.jointNames.map(name=>name.endsWith(tag)?fingers.indexOf(name.split('_')[0]):-1)
  const {chart,ray,wrist}=handFrame(body,side)
  const web=firstWeb(chart,ray)
  const samples=[],point=new Vector3(),influence=new Float32Array(5)
  const nails=body.nailMask
  const adjacent=new Map()
  for(let k=0;k<anchor.length;k+=3){
    if((anchor[k]>0)!==(side==='left'))continue
    point.fromArray(anchor,k).multiplyScalar(1000)
    if(point.distanceToSquared(wrist)>245*245)continue
    const [x,y,z]=chart(point)
    const mask=smooth(-74,-15,y)
    if(!mask||Math.abs(x)>110||Math.abs(z)>150)continue
    const i=k/3
    influence.fill(0)
    for(let j=offsets[i];j<offsets[i+1];j++){
      const id=ids[jointIds[j]]
      if(id>=0)influence[id]+=weights[j]
    }
    const owner=influence.indexOf(Math.max(...influence))
    const back=backProfile(x,y,z,ray)
    const finger=influence[owner]>.12?fingerProfile(point,ray[owner]):null
    const nail=nails?.[i]??0
    const thumb=owner===0&&finger?smooth(.08,.56,influence[0]):0
    const sample={i,k,x,y,nail,mask,...back,...finger,thumb,fold:0}
    if(!nail)web?.sample(sample,z)
    samples.push(sample)
    if(!nail)adjacent.set(i,sample)
  }
  // Measure proximity to the nail margin through the connected surface.
  // A nearby fingertip in a pinching pose cannot become a second cuticle.
  for(let j=0;j<triangles.length;j++)if(nails?.[triangles[j]]){
    const start=j-j%3
    for(let c=start;c<start+3;c++){
      const sample=adjacent.get(triangles[c])
      if(sample)sample.fold=Math.max(sample.fold,smooth(.0,.48,nails[triangles[j]]))
    }
  }
  return {samples,web}
}

export function handChart(body,side){
  let cache=charts.get(body)
  if(!cache)charts.set(body,cache={})
  return cache[side]??=build(body,side)
}
export function handSamples(body,side){return handChart(body,side).samples}
