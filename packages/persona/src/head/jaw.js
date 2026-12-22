// Coordinated jaw edits in the neutral frame, before expression skinning.
// The archives contain facial joints and a dental mesh, not a measured skull.
import {Matrix3,Vector3} from 'three'
import {HEAD,LEFT,JOINTS} from './archive.js'

export const structure={
  'Upper jaw':[
    ['maxillaDepth','Maxilla projection'],['midfaceLength','Midface length'],
    ['dentalWidth','Dental arch width']
  ],
  'Lower jaw':[
    ['mandibleDepth','Mandible projection'],['jawPitch','Jaw plane tilt'],
    ['biteDepth','Lower bite offset']
  ]
}
const keys=Object.values(structure).flat().map(([id])=>id)
const ramp=x=>x<=0?0:x>=1?1:x*x*(3-2*x)
const read=x=>Math.max(-1,Math.min(1,(Number(x)||0)/100))

export function jawFit(db,anchor){
  const m=db.fit
  const inverse=new Matrix3().set(m[0],m[1],m[2],m[4],m[5],m[6],m[8],m[9],m[10]).invert()
  const v=new Vector3()
  // In this archive, the lower dental driver descends from the
  // mandible pivot. Tongue weights and mixed gum weights follow the archive.
  const hinge=698,upper=697,lower=787
  const arch=new Int8Array(JOINTS)
  for(let j=0;j<JOINTS;j++)arch[j]=j===upper?-1:j===lower?1:arch[db.parents[j]]||0
  const fields=[]
  function position(a,i){
    const x=a[i],y=a[i+1],z=a[i+2]
    const axis=j=>10*(x*m[j]+y*m[j+1]+z*m[j+2]+m[j+3])
    return [axis(0),axis(4)-1600,axis(8)]
  }
  function add(index,x,y,z,dental=0,isArch=false){
    // Blend across the closed lip seam to avoid peeling one lip off the other.
    const support=isArch?1:ramp((-y-12)/34)*ramp((y+135)/34)*ramp((z-31)/50)*ramp((77-Math.abs(x))/30)
    if(!support)return
    const mandible=isArch?dental:ramp((-y-51)/26)
    const mouth=isArch?1:ramp((z-72)/37)*ramp((-y-33)/20)*ramp((y+95)/23)*ramp((48-Math.abs(x))/21)
    fields.push({index,x,y,z,support,mandible,mouth,left:ramp((x+9)/18)})
  }
  function build(){
    for(let i=0;i<HEAD;i++){
      const j=3*i
      if(db.mask[i]>0)add(3*JOINTS+j,anchor[j]*1000,anchor[j+1]*1000-1600,anchor[j+2]*1000)
    }
    for(let i=HEAD;i<LEFT;i++){
      let weight=0
      for(let j=db.skinOffsets[i];j<db.skinOffsets[i+1];j++)if(arch[db.skinIds[j]]>0)weight+=db.skinWeights[j]
      add(3*(JOINTS+i),...position(db.native,3*i),Math.min(1,weight),true)
    }
    for(let j=0;j<JOINTS;j++){
      if(j===hinge||j<=85)continue
      add(3*j,...position(db.bindOrigin,3*j),arch[j]>0?1:0,arch[j]!==0)
    }
  }
  return (base,settings)=>{
    if(!settings)return base
    // Ease the high end of forward pitch before the underside of the chin
    // folds against the pinned throat on open-mouth poses. Keep both arches
    // and skin on the same rotation.
    const side=values=>keys.map(k=>{
      const x=read(values?.[k])
      return k==='jawPitch'&&x>.4 ? .4+.27*Math.tanh((x-.4)/.27) : x
    })
    const a=side(settings.left),b=side(settings.right)
    if(!a.some(Boolean)&&!b.some(Boolean))return base
    if(!fields.length)build()
    const out=base.slice(),weights=new Float64Array(keys.length)
    for(const {index,x,y,z,support,mandible,mouth,left} of fields){
      for(let k=0;k<weights.length;k++)weights[k]=left*a[k]+(1-left)*b[k]
      const [maxilla,length,width,jaw,angle,bite]=weights
      // Common translation keeps the two arches together. Limit relative
      // travel at the incisors while allowing larger changes to the chin.
      const shared=1.65*(maxilla+jaw)
      const relation=.55*(jaw-maxilla)
      const upperOffset=-.75*Math.tanh(relation)
      const offset=1.5*Math.tanh(relation+bite)
      const front=shared+upperOffset+mandible*offset+2.25*(1-mouth)*(mandible*jaw+(1-mandible)*maxilla)
      // Rotate the supported tissue around the transverse axis near the hinge.
      const theta=.046*angle,c=Math.cos(theta)-1,s=Math.sin(theta)
      const dx=.069*width*x*mouth
      const dy=-3.5*length+c*(y+36)-s*(z-34)
      const dz=front+s*(y+36)+c*(z-34)
      v.set(dx,dy,dz).applyMatrix3(inverse).multiplyScalar(.1*support)
      out[index]+=v.x;out[index+1]+=v.y;out[index+2]+=v.z
    }
    return out
  }
}
