// Geometry in the calibrated head frame (mm). Joint 698 drives the lower
// arch, 804 drives the jaw skin. They share a pivot in the rest archive.
import {Matrix3,Vector3} from 'three'
import {HEAD,JOINTS,LEFT} from './archive.js'
export const supportControls={
  Skeleton:[
    ['maxillaAdvance','Upper jaw forward'],['maxillaLift','Upper jaw height'],['maxillaPitch','Upper jaw pitch'],
    ['archCant','Bite plane cant'],['archYaw','Bite plane yaw'],['archAdvance','Both jaws forward'],
    ['mandibleAdvance','Lower jaw forward'],['boneRamus','Ramus length'],['boneBody','Jaw body length'],
    ['boneAngle','Mandible angle'],['boneSpan','Jaw corner span'],['chinShift','Chin deviation'],
    ['boneChinHeight','Chin bone height'],['boneChinDepth','Chin bone projection'],
    ['pivotHeight','Jaw pivot height'],['pivotDepth','Jaw pivot depth'],
    ['upperArchWidth','Upper arch width'],['lowerArchWidth','Lower arch width'],
    ['upperArchDepth','Upper arch depth'],['lowerArchDepth','Lower arch depth'],
    ['openingGlide','Opening glide'],['sideGlide','Side glide']
  ],
  Tissue:[
    ['temporalPad','Temple fat'],['deepCheek','Deep cheek support'],['medialPad','Inner cheek fat'],
    ['middlePad','Middle cheek fat'],['lateralPad','Outer cheek fat'],['buccalPad','Buccal fullness'],
    ['jowlPad','Jowl fullness'],['submentalPad','Under-chin thickness'],['mentalPad','Chin pad thickness'],
    ['masseterBulk','Masseter bulk'],['orbitalPad','Lower orbital pad'],
    ['submalarDepth','Under-cheek depth'],['malarShift','Cheek pad lift']
  ]
}
const sat=x=>Math.max(0,Math.min(1,x))
const ease=x=>sat(x)**2*(3-2*sat(x))
const factor=(s,k)=>Math.max(-1,Math.min(1,(s?.[k]||0)*.01))
const keys=supportControls.Skeleton.slice(0,-2).map(([id])=>id)
// Template-attached compartments. The direction is transported by the edited
// local surface frame. Centres stay attached to the same patch on every head.
// Centre, support radii, nominal outward direction, maximum thickness change.
const pads=[
  [66,28,63,18,35,38,1,0,.16,3.6], [29,-26,111,21,15,19,.2,.24,1,3.4],
  [24,-41,115,12,17,15,.36,.02,1,2.8], [43,-32,103,15,20,21,.58,.06,1,3.6],
  [59,-25,79,14,26,27,1,0,.38,3.4], [48,-52,94,19,20,24,.89,-.1,.76,4.8],
  [38,-78,94,18,17,24,.8,-.6,.52,3.9], [12,-111,78,30,18,24,.1,-1,.1,4.8],
  [9,-94,114,19,15,18,.2,-.12,1,3.2], [56,-58,66,17,27,22,1,0,.25,4.4],
  [32,-6,106,15,8,16,.2,0,1,1.7],
  [56,-47,86,20,16,28,.85,-.06,.77,-4.5,submalar],
  [41,-31,104,18,16,23,.57,.1,1,4.3,shift]
]
// The depression slopes toward the mouth. Keep it off the lip corner,
// orbital margin and jawline. Lift trades fullness across the malar crest
// using a signed derivative of the pad, rather than inflating both bands.
function submalar(u,v,w){
  return Math.exp(-(u*u+(v-.74*u)**2+w*w))
}
function shift(u,v,w){
  const h=v-.37*u
  return 2.33*h*Math.exp(-(u*u+h*h+w*w))
}
export function createSupport(db,anchor){
  const f=db.fit,m=new Matrix3().set(f[0],f[1],f[2],f[4],f[5],f[6],f[8],f[9],f[10])
  const inv=m.clone().invert(),tmp=new Vector3()
  const local=(p,i)=>new Vector3().fromArray(p,i*3).applyMatrix3(m).add(new Vector3(f[3],f[7]-160,f[11])).multiplyScalar(10)
  const origin=i=>i<JOINTS?local(db.bindOrigin,i):i<JOINTS+HEAD?
    new Vector3().fromArray(anchor,3*(i-JOINTS)).multiplyScalar(1000).sub(new Vector3(0,1600,0)):local(db.native,i-JOINTS)
  const cache=new Map()
  const at=(i,base)=>origin(i).add(tmp.fromArray(base,i*3).applyMatrix3(m).multiplyScalar(10))
  function add(out,i,x,y,z){
    tmp.set(x,y,z).applyMatrix3(inv).multiplyScalar(.1)
    out[i]+=tmp.x;out[i+1]+=tmp.y;out[i+2]+=tmp.z
  }
  // Transport a thickness direction with two tangents on the local face.
  function padField(n){
    if(cache.has(n))return cache.get(n)
    const [cx,cy,cz,rx,ry,rz,nx,ny,nz,depth,profile]=pads[n]
    const result=[]
    for(const sign of [-1,1]){
      const axis=new Vector3(sign*nx,ny,nz).normalize()
      const u=new Vector3().crossVectors(axis,Math.abs(ny)>.9?new Vector3(0,0,1):new Vector3(0,1,0)).normalize()
      const v=new Vector3().crossVectors(axis,u),centre=new Vector3(sign*cx,cy,cz)
      const targets=[centre,centre.clone().addScaledVector(u,12),centre.clone().addScaledVector(v,12)]
      const ids=[],dist=[Infinity,Infinity,Infinity],weights=[]
      for(let j=0;j<HEAD;j++){
        if(!db.mask[j])continue
        const p=origin(j+JOINTS),x=p.x*sign
        if(x< -10||p.z<15)continue
        const d=((x-cx)/rx)**2+((p.y-cy)/ry)**2+((p.z-cz)/rz)**2
        if(d>8)continue
        const shield=ease((p.z-20)/25)*ease((p.y+150)/25)*ease((x+10)/20)
        const falloff=profile?profile((x-cx)/rx,(p.y-cy)/ry,(p.z-cz)/rz)*
          ease((x-25)/12)*ease((-p.y-6)/11)*ease((p.y+73)/13):Math.exp(-d)
        const w=depth*falloff*shield*ease((8-d)/3)
        if(Math.abs(w)>1e-6)weights.push(3*(j+JOINTS),w)
        targets.forEach((t,k)=>{const a=p.distanceToSquared(t);if(a<dist[k]){dist[k]=a;ids[k]=j+JOINTS}})
      }
      const normal=points=>new Vector3().crossVectors(points[1].sub(points[0]),points[2].sub(points[0])).normalize()
      result.push({sign,axis,ids,normal,rest:normal(ids.map(origin)),weights:Float32Array.from(weights)})
    }
    cache.set(n,result)
    return result
  }
  function tissue(base,s){
    let out=base
    supportControls.Tissue.forEach(([id],n)=>{
      if(!s.left?.[id]&&!s.right?.[id])return
      if(out===base)out=base.slice()
      for(const {sign,axis,ids,normal,rest,weights} of padField(n)){
        const amount=factor(sign>0?s.left:s.right,id)
        if(!amount)continue
        const cur=normal(ids.map(i=>at(i,base)))
        const rot=new Vector3().crossVectors(rest,cur)
        const d=axis.clone()
        if(rot.lengthSq()>1e-8)d.applyAxisAngle(rot.normalize(),Math.min(.36,rest.angleTo(cur)))
        d.multiplyScalar(.1*amount).applyMatrix3(inv)
        for(let j=0;j<weights.length;j+=2){
          const k=weights[j],w=weights[j+1]
          out[k]+=w*d.x;out[k+1]+=w*d.y;out[k+2]+=w*d.z
        }
      }
    })
    return out
  }
  const fields=[]
  function prepare(){
    for(let i=86;i<JOINTS+LEFT;i++){
      const skin=i>=JOINTS&&i<JOINTS+HEAD,j=i-JOINTS
      if(skin&&!db.mask[j])continue
      const {x,y,z}=origin(i),side=ease((x+14)/28)
      const pivot=i===698||i===804
      let arch=null
      if(i>=JOINTS+HEAD){
        arch=0
        for(let k=db.skinOffsets[j];k<db.skinOffsets[j+1];k++)if(db.skinIds[k]>=787)arch+=db.skinWeights[k]
        arch=sat(arch)
      }else if(i===697)arch=0
      else if(i>=787&&i<=803)arch=1
      const ax=Math.abs(x),support=arch!==null?1:ease((-y-8)/32)*ease((y+144)/36)*ease((z-20)/48)*ease((81-ax)/25)
      const corner=Math.exp(-(((ax-58)/24)**2+((y+74)/29)**2+((z-49)/38)**2))*ease((z-10)/24)
      if(!pivot&&!support&&corner<.001)continue
      const lower=arch??ease((-y-50)/30)
      const chin=ease((-y-70)/25)*ease((z-56)/38)*ease((50-ax)/30)
      fields.push({i,side,arch,support,lower,corner,chin,pivot})
    }
  }
  function skeleton(base,s){
    if(!keys.some(k=>s.left?.[k]||s.right?.[k]))return base
    if(!fields.length)prepare()
    const out=base.slice(),left=keys.map(k=>factor(s.left,k)),right=keys.map(k=>factor(s.right,k))
    const avg=left.map((v,i)=>(v+right[i])*.5)
    const hinge=at(698,base),incisor=at(697,base)
    const jaw=at(JOINTS+5339,base),tip=at(JOINTS+16958,base)
    // Sagittal link directions. Width is independent of these two lengths.
    const ramus=jaw.clone().sub(hinge),body=tip.clone().sub(jaw)
    ramus.x=body.x=0;ramus.normalize();body.normalize()
    const w=new Float64Array(keys.length)
    for(const {i,side,arch,support,lower,corner,chin,pivot} of fields){
      if(pivot){add(out,3*i,0,3*avg[14],3*avg[15]);continue}
      // One coherent frame for rigid motion. Regional lengths and arch
      // shapes may differ on each side, blended across the midline.
      for(let k=0;k<w.length;k++)w[k]=right[k]+side*(left[k]-right[k])
      const {x,y,z}=at(i,base)
      const up=1-lower,archWeight=arch!==null?1:ease((z-72)/38)*ease((50-Math.abs(x))/24)*ease((y+100)/24)
      const pitch=.052*avg[2]*up,roll=.043*avg[3],yaw=.043*avg[4]
      const a=x-incisor.x,b=y-incisor.y,c=z-incisor.z
      const r=b*Math.cos(pitch)-c*Math.sin(pitch),t=b*Math.sin(pitch)+c*Math.cos(pitch)
      const u=a*Math.cos(yaw)+t*Math.sin(yaw)
      const width=up*w[16]+lower*w[17],depth=up*w[18]+lower*w[19]
      let dx=u*Math.cos(roll)-r*Math.sin(roll)-a+width*.072*x*archWeight
      let dy=u*Math.sin(roll)+r*Math.cos(roll)-b+up*2.3*avg[1]
      let dz=t*Math.cos(yaw)-a*Math.sin(yaw)-c+2.7*avg[5]+2*(up*avg[0]+lower*avg[6])+2.1*depth*ease((z-65)/46)*archWeight
      // Shift the angle along the ramus. Rotate the body around the angle
      // then carry the anterior arch and chin along the changed link.
      const link=arch===null?w:avg
      const length=3*link[7],extension=3.5*link[8],turn=.048*link[9]
      const back=arch===null?corner:0,front=arch===null?lower*ease((z-46)/57):lower
      dy+=front*(length*ramus.y+extension*body.y+(y-jaw.y)*(Math.cos(turn)-1)-(z-jaw.z)*Math.sin(turn))
      dz+=front*(length*ramus.z+extension*body.z+(z-jaw.z)*(Math.cos(turn)-1)+(y-jaw.y)*Math.sin(turn))
      if(arch===null){
        dx+=chin*3.6*avg[11]
        dy-=chin*4*w[12]
        dz+=chin*3.6*w[13]
      }
      add(out,3*i,support*dx+back*4*w[10]*Math.tanh(x/12),support*dy+back*length*ramus.y,support*dz+back*length*ramus.z)
    }
    return out
  }
  return (base,s)=>s?tissue(skeleton(base,s),s):base
}
