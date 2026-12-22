import {clamp,smooth,normals} from '../math/mesh.js'
import {handChart} from './hand-landmarks.js'
import {localNormals} from './local-normals.js'

// Reuse the same triangle patch through parameter drags and pose changes.
const patches=new WeakMap()

// No handDetail entry means the original skin, including on older projects.
// Surface parameters are local to one hand and have no effect on the light rig.
export const handFields=[
  ['tendon','Extensor tendons',44,0,150],['tendonFlex','Tendon response',45],
  ['knuckle','Knuckle contours',35,0,150],['cushion','Soft tissue depth',32],
  ['ridge','Finger joint relief',0,0,150],
  ['distalRidge','End joint relief',0,-50,150],
  ['tendonLight','Tendon lightness',22],['knuckleSheen','Knuckle sheen',32,0,150],
  ['knuckleLight','Knuckle lightness',0,-100],['knuckleContrast','Knuckle contrast',20],
  ['blanch','Pale knuckle crests',28,0,150],
  ['veinColor','Vein color',38,0,150],['veinRelief','Vein relief',12,0,150],
  ['veinWidth','Vein width',100,40,160],['veinPattern','Vein layout',50],
  ['veinSweep','Vein sweep',0,-100],
  ['lightness','Hand lightness',0,-100],['saturation','Hand saturation',0,-100],
  ['cool','Cool undertone',0,-100],['pigment','Pigment variation',35,0,150],
  ['backWarmth','Back of hand warmth',0,-100,150],
  ['mcpWarmth','Base knuckles',42,-100,150],['pipWarmth','Middle joints',53,-100,150],
  ['dipWarmth','End joints',40,-100,150],['tipWarmth','Fingertips',28,-100,150],
  ['thumbWarmth','Thumb pad warmth',12,-100,150],['thumbLight','Thumb lightness',0,-100],
  ['thumbContrast','Thumb pad contrast',0,0,125],
  ['webFlush','Thumb web flush',30],['webScatter','Finger web translucency',25,0,125],
  ['cuticleWarmth','Nail folds',24,-100,150],['wrinkles','Joint creases',18],
  ['roughness','Surface roughness',0,-100]
].map(([id,label,value,min=0,max=100])=>({id,label,value,min,max,unit:'%',step:1}))
const source=Object.fromEntries(handFields.map(c=>[c.id,c.value]))
export const sourceHandDetail={left:{...source},right:{...source,veinPattern:36}}
export function checkedHandDetail(input){
  const sides={}
  for(const side of ['left','right']){
    const d=input?.[side]
    if(!d||typeof d!=='object'||Array.isArray(d))continue
    sides[side]=Object.fromEntries(handFields.map(({id,min,max})=>[id,
      Number.isFinite(d[id])?clamp(d[id],min,max):sourceHandDetail[side][id]]))
  }
  return sides
}

function length(positions,i,j){
  const x=positions[i]-positions[j],y=positions[i+1]-positions[j+1],z=positions[i+2]-positions[j+2]
  return Math.sqrt(x*x+y*y+z*z)
}

function bindHand(body,side,d,rest,attrs,raised){
  const {samples,web}=handChart(body,side)
  const {footField:field,footRelief:relief,footVein:vein,footStyle:style}=attrs
  const cover=1-.007*d.cushion
  const entries=[],folds=[]
  const drivers=new Map()
  for(const p of samples){
    const {k,i,mask,mcp,contour,owner,tendon,nail,dorsal,fold}=p
    const skin=mask*(1-nail)
    // A raised plate replaces the painted nail. Restore the skin under
    // its outline, without displacing the supporting bed.
    const pigment=raised?mask:skin
    // The thumb has one interphalangeal joint. Its broad basal pad
    // does not carry the same polished ridge as a bent finger joint.
    const pip=p.pip??0
    const back=skin*d.backWarmth*.003*p.back
    const pad=d.thumbContrast*.01*p.thumb*skin
    const joint=Math.max(0,mcp+p.sheen+.08*p.cap)+(.67-.5*p.thumb)*pip+(.35-.08*p.thumb)*(p.dip??0)
    // Stretching over bone thins the apparent capillary layer on the
    // crest. Its pigment is independent of the moving specular highlight.
    const warmth=back+pad*(p.padColor??0)+.01*(skin*(d.mcpWarmth*(mcp-.28*p.cap)-d.blanch*p.blanch
      +d.webScatter*(1.7*p.webTip-.4*p.cleft)+d.pipWarmth*pip*(1-.66*p.thumb)
      +d.dipWarmth*(p.dip??0)*(1-.48*p.thumb)+d.cuticleWarmth*fold)
      +pigment*(d.tipWarmth*(p.tip??0)+d.thumbWarmth*(p.pulp??0)*p.thumb))
    const hinge=(p.ridge??0)*cover*d.ridge*.01*(1-.83*p.thumb)
    const distal=(p.distal??0)*cover*d.distalRidge*.01
    const crest=cover*(d.knuckle*.012*contour+d.tendon*.012*tendon)+.36*hinge+.94*distal
    const m=4*i
    // Hand and foot vertices are disjoint. Share four existing vec4 slots
    // to stay under the attribute limit on mobile and UV-split geometry.
    field.array.set([warmth,pigment*d.pigment*.01,skin*(p.crease??0)*d.wrinkles*.01,
      skin*(joint*d.knuckleSheen*.01-.01*d.roughness)],m)
    const profile=Math.max(tendon*Math.min(1,d.tendon*.02),contour*Math.min(1,d.knuckle*.02))
    // Keep midtone value nearly constant as the superficial flush changes.
    const light=mask*.01*d.lightness+.32*back+pad*(p.padLight??0)+skin*(.002*d.knuckleLight*p.shoulder
      +.0025*d.knuckleContrast*(p.radial-.45*p.shoulder)+.05*p.cap+.08*pip*p.thumb
      +.0046*d.webScatter*p.cleft+.01*d.blanch*(.24*p.peak-.34*p.blanch)
      -.001*d.knuckle*(.32*p.shoulder+1.15*p.outerHead))
      +pigment*p.thumb*(.003*d.thumbLight*(p.thumbEnd??0)+.12*(p.thumbSide??0))
    relief.array.set([skin*Math.max(profile*cover,hinge),pigment*d.cool*.01,light,mask*.01*d.saturation],m)
    // The dorsal vein chart ends at the metacarpals. The same channel
    // carries the signed amplitude of the finger hood further along.
    const sweep=.1*d.veinSweep*p.sweep
    vein.array.set([p.x-sweep,p.y,p.line??0,(dorsal-hinge)*skin],m)
    // Only the back uses the layout slot. On the thumb shaft it stores
    // the strength of the thicker dorsal layer, with the opposite sign.
    const density=pad*(p.padDensity??0)
    const pattern=density>0&&!dorsal?-density:.01*d.veinPattern
    style.array.set([.01*d.veinColor*(.7+.3*cover),.01*d.veinWidth,.01*d.veinRelief*cover,pattern],m)
    const wall=skin*(p.wall??0)
    if(wall&&d.webFlush)folds.push({m,light,warmth,wall,rim:skin*p.rim})
    if(skin*crest===0)continue
    const entry={k,m,light,wall,shift:skin*crest,tendon:skin*tendon*cover*d.tendon*.012,owner}
    entries.push(entry)
    if(owner&&tendon>.12&&d.tendonFlex){
      if(!drivers.has(owner))drivers.set(owner,{a:p,b:p,drive:0})
      const ray=drivers.get(owner)
      if(ray.a.y>p.y)ray.a=p
      if(ray.b.y<p.y)ray.b=p
    }
  }
  // Compare an intact dorsal span before adding relief. A shorter projected
  // length due to the camera alone must never tighten a tendon.
  let span
  function rebind(positions){
    for(const ray of drivers.values()){
      ray.rest=length(positions,ray.a.k,ray.b.k)
      ray.drive=0
    }
    span=folds.length?length(positions,web.thumb.k,web.index.k):0
  }
  rebind(rest)
  for(const entry of entries)entry.driver=drivers.get(entry.owner)
  let previous=0
  function flush(positions){
    if(!(span>.001))return false
    const width=length(positions,web.thumb.k,web.index.k)
    const gain=.01*d.webFlush*smooth(1.08,.75,width/span)
    if(gain===previous)return false
    previous=gain
    for(const {m,light,warmth,wall,rim} of folds){
      // The deeper wall loses light as the thumb closes. The thin
      // index-side rim retains more transmitted red light.
      field.array[m]=warmth+gain*(4.3*wall+3.6*rim)
      relief.array[m+2]=light-gain*wall
    }
    return true
  }
  function update(positions,normal){
    const colorChanged=flush(positions)
    for(const ray of drivers.values()){
      if(ray.rest<.01)continue
      const strain=length(positions,ray.a.k,ray.b.k)/ray.rest-1
      ray.drive=.01*d.tendonFlex*(smooth(.001,.06,strain)*.48-smooth(-.001,-.08,strain)*.38)
    }
    for(const entry of entries){
      const {k,m,light,tendon,shift,driver}=entry
      const extra=tendon*(driver?.drive??0)
      const lift=clamp(shift+extra,-.65,2.75)
      if(tendon)relief.array[m+2]=light+(.003*d.tendonLight)*(tendon+extra)-entry.wall*previous
      const metres=.001*lift
      positions[k]+=metres*normal[k]
      positions[k+1]+=metres*normal[k+1]
      positions[k+2]+=metres*normal[k+2]
    }
    return colorChanged
  }
  return {side,samples,entries,update,rebind}
}

export function raisedFingernails(digits,side){
  return !!(digits?.[side]?.fingerPlates??digits?.fingerPlates)
}

export function createHandDetail({body,mesh,rest=body.anchor,settings=sourceHandDetail,digits}){
  const attrs=mesh.geometry.attributes
  const fields=[attrs.footField,attrs.footVein,attrs.footStyle,attrs.footRelief]
  const hands=Object.entries(checkedHandDetail(settings)).map(([side,d])=>
    bindHand(body,side,d,rest,attrs,raisedFingernails(digits,side)))
  const displaced=hands.some(h=>h.entries.length)
  let scratch,patch
  for(const f of fields)f.needsUpdate=true
  return {
    displaced,
    rebind(positions=body.anchor){for(const hand of hands)hand.rebind(positions)},
    shade(positions,source,out){
      if(!patch){
        const cache=patches.get(body)??{}
        patches.set(body,cache)
        const active=hands.filter(h=>h.entries.length)
        const key=active.length===2?'both':active[0]?.side??'none'
        patch=cache[key]??=localNormals(body.anchor.length/3,body.triangles,active.map(h=>h.samples))
      }
      patch(positions,source,out)
    },
    update({positions,normal}){
      const n=normal??(displaced&&normals(positions,body.triangles,scratch??=new Float32Array(positions.length)))
      let changed=false
      for(const hand of hands)if(hand.update(positions,n))changed=true
      if(changed)attrs.footField.needsUpdate=true
      if(changed||displaced)attrs.footRelief.needsUpdate=true
    },
    dispose(){
      for(const {samples} of hands)for(const {i} of samples){
        for(const f of fields)f.array.fill(0,4*i,4*i+4)
      }
      for(const f of fields)f.needsUpdate=true
    }
  }
}
