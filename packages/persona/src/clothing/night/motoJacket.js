// Open, asymmetric double rider. The two facings, pocket welts and belt
// ends are attached after the shell relaxes, in the fitted panels' frames.
import {Quaternion,Vector3} from 'three'
import {shoulderHeight} from '../jacket-builder.js'
import {bodyColliders} from '../cloth-contact.js'
import {grid,mix,smooth,bell,crease,settle} from '../sand-finish.js'
import {finishFront,finishBack,finishSleeve,finishShoulder} from './moto-trim.js'
export {finish} from './moto-leather.js'

const {PI,sin,cos,min,max}=Math
const leather=(name,roughness,fit={},color='#1e1e1f')=>({
  name,fit,fabric:'leather',color,material:{roughness,weaveContrast:.07,weaveTiling:9,weaveNormalStrength:.32}
})
export const regions={
  whole:leather('Whole',.44,{length:100,ease:0}),
  body:leather('Shell',.46),
  sleeves:leather('Sleeves',.43,{ease:0,length:100}),
  lapels:leather('Collar and lapels',.395),
  belt:leather('Belt and keepers',.425),
  welts:leather('Facings and pockets',.45,{},'#111113'),
  thread:leather('Topstitching',.72,{},'#333134'),
  hardware:leather('Antique nickel',.34,{},'#a29e96')
}
Object.assign(regions.hardware.material,{metalness:.91,weaveContrast:0,weaveNormalStrength:0})

// The long ridge of each compression fold runs obliquely around the arm.
// Let the ridges split and fade into the smoother underside and zip vent.
function compression(a,v,sign){
  const c=cos(a),s=sin(a),x=v*410
  const cap=x+40*c+13*s+8*sin(2*a+.7)+sign*4
  const elbow=x+15*s-21*c+11*sin(3*a+v*6+sign*.5)
  const wrist=x+9*c+5*sin(2*a+v*19)+sign*9*s
  const crown=.25+.75*smooth(.56-.68*c)
  const front=.5+.5*s
  const ripple=sin(6*a+3*sin(v*9))+sin(9*a+27*v+cos(a*5+19*v))
  return smooth(v*28)*smooth((1-v)*12)*(
    crown*(9*crease((cap-12)/13)+7*crease((cap-40)/9)+5*crease((cap-65)/16))+
    (7.9*crease((x-102+27*c-9*s+sign*6)/16)+3.8*crease((x-121+19*c-14*s)/8))*front+
    (4.4*crease((elbow-148)/17)+7*crease((elbow-177)/12)+6*crease((elbow-201)/16)
      +4.3*crease((elbow-221)/11)+3.3*crease((elbow-247)/17))*(.36+.64*crown)+
    (3.7*crease((wrist-283)/15)+5*crease((wrist-305)/10)+3.8*crease((wrist-332)/18)
      +3*crease((wrist-359)/10))*(.3+.7*crown)+1.48*ripple)
}

export function cut(b,body,frame,item){
  const joint=name=>new Vector3().fromArray(frame.joints,3*body.jointNames.indexOf(name))
  const mm=(joint('neck_01').y-b.waist)/329
  const at=(x,h,z)=>new Vector3(x*mm,b.waist+h*mm,z*mm)
  const {whole,sleeves}=item.regions
  const ease=whole.fit.ease*.86,drop=(whole.fit.length-100)*3
  const crown=shoulderHeight(body,frame,b.waist,mm)+10
  const panels=[],trim=[]
  const lower=64,cap=40,cols=44,neck=20,rows=112
  for(const sign of [-1,1]){
    const suffix=sign>0?'_l':'_r'
    const arm=joint('upperarm'+suffix),elbow=joint('lowerarm'+suffix),wrist=joint('hand'+suffix)
    const width=sign*arm.x/mm+28+ease
    const under=(arm.y-b.waist)/mm-66
    const tip=sign*wrist.x/mm+5+2.2*(sleeves.fit.length-100)
    const frontBack=[]
    let stand
    for(const front of [true,false]){
      const side=front?sign:-sign,n=front?cols:cols+neck
      const shell=grid(b,'body',n,lower+cap,(u,v,i,j)=>{
        const below=min(j/lower,1),t=max(0,(j-lower)/cap)
        const opening=front?99-46*smooth(below/.77)+5*sin(PI*below)+sign*3:0
        const blend=front?1:smooth(u*2)
        const pit=mix(182,under,blend)
        const hem=-104-drop-(front?28:0)*(1-u)**1.4+4*sin(PI*u)
        const h=mix(hem,pit,below)
        const waist=bell((h-13)/107)
        const span=width+10*(1-below)**2-5*waist
        const angle=mix(Math.asin(opening/span),PI/2,u)
        const r=sin(angle),depth=cos(angle)
        const center=26+9*waist
        const bust=bell((h-147)/90)
        const x=span*r
        const z=center+depth*(front?136+20*bust+ease-9*waist:-118-5*(1-below)**2-ease+5*waist)
          +(front?16:0)*sin(2*angle)
        if(!t)return at(sign*x,h,z)
        // Half an elliptical armscye on each side of the shoulder seam.
        // The back has extra columns for the nape inside the neck turn.
        const shoulder=max(0,(i-(n-cols))/cols),back=front?1:min(1,i/neck)
        const sleeve=smooth((shoulder-.32)/.68)
        const height=crown+17*(1-shoulder)+3*shoulder
        const high=mix(338,height,blend)
        const tx=74*back+shoulder*(width-81)
        const ty=mix(t, .5-.5*cos(PI*t),sleeve)
        const tz=mix(-79,arm.z/mm,smooth(back))
        const radius=front?59:-59
        const swell=sin(PI*t)*(front?11:-20)
        const capDepth=mix(z,tz,t)+mix(swell,radius*sin(PI*t),sleeve)
        const inner=mix(z,tz,t**1.54)+swell*.54
        // Leave room for the turned neck and shoulder seams of a shirt.
        const bridge=(front?1:-.4)*16*bell((t-.83)/.23)*sin(PI*t)*2.4*(1-sleeve)
        return at(sign*mix(x,tx,smooth(t)),mix(pit,high,ty),mix(inner,capDepth,sleeve)+bridge)
      },side<0)
      shell.fold=(u,v,p)=>{
        const h=(p.y-b.waist)/mm
        const x=u*(front?218:316)+4*sin(h*.027+3*u+sign)
        const fall=smooth((1-v)*10)*smooth(v*9)*smooth((1-u)*8)*smooth(u*12)
        const pull=bell((h-165)/95),sideFold=crease((x-(front?168:270)-h*.062)/17)
        const flank=crease((x-(front?120:215)+.13*h+5*sign)/21)
        const creaseLine=crease((x-(front?63:118)-.128*h)/29)
        return fall*((3+5*pull)*sideFold+4*flank+3*creaseLine+
          4.2*pull*crease((h-98-.51*x+sign*6)/15)+
          1.02*sin(x*.18+h*.036+sin(u*8+h*.023))+
          (front?1.4:3)*sin(x*.057+sin(h*.019+sign)*.82))
      }
      panels.push(shell)
      const sleeve=grid(b,'sleeves',cap,rows,(u,v,i)=>{
        const root=shell[lower+i][n].p
        if(!v)return root.clone()
        const a=PI*u,x=mix(sign*root.x/mm,tip,v)
        const d=sign*x*mm
        const center=x<sign*elbow.x/mm?
          arm.clone().lerp(elbow,(d-arm.x)/(elbow.x-arm.x)):
          elbow.clone().lerp(wrist,(d-elbow.x)/(wrist.x-elbow.x))
        const radius=53-14*v+8*bell((v-.145)/.123)+4*bell((v-.53)/.18)+sleeves.fit.ease*.64+ease*.26
        const fall=10-4*v+3*bell((v-.8)/.18)
        const y=center.y-mm*(fall+radius*cos(a)-16*bell((v-.104)/.138)*smooth((u-.28)/.55))
        const z=center.z+mm*(6*smooth((v-.79)/.21)+(front?1:-1)*(radius-3+6*smooth((v-.72)/.21))*sin(a))
        const blend=smooth(v/.181)
        return new Vector3(d,mix(root.y,y,blend),mix(root.z,z,blend))
      },side>0)
      sleeve.fold=(u,v)=>compression((front?1:-1)*u*PI,v,sign)
      panels.push(sleeve)
      frontBack.push(shell)
      trim.push(()=>{
        for(const [j,row] of shell.entries())for(const [i,k] of row.entries()){
          const u=i/n,h=(k.p.y-b.waist)/mm
          const shadow=.46*bell((j-lower)/16)*bell((1-u)/.19)+.34*bell((i-n)/1.5)
            +.25*bell((j-10)/1.5)+(front?.47*bell((u-.15)/.24)*bell((h-231)/58):0)
          b.occlusion[k.id]=min(.84,b.occlusion[k.id]+shadow)
        }
        for(const [j,row] of sleeve.entries())for(const [i,k] of row.entries()){
          const shadow=.4*bell(j/1.8)+(.24+.52*bell(j/24))*(1-smooth(i/28))
          b.occlusion[k.id]=min(.86,b.occlusion[k.id]+shadow)
          b.uv[k.id*2]=mm*(185-62*j/rows)*i/cap
          b.uv[k.id*2+1]=mm*410*j/rows
        }
        finishSleeve(b,sleeve,front,side)
        if(front)finishFront(b,shell,sign,mm)
        else stand=finishBack(b,shell,sign,neck)
      })
    }
    trim.push(()=>finishShoulder(b,...frontBack,sign,stand))
  }
  settle(b,panels,bodyColliders(body,frame)[0].tree,.013)
  for(const finish of trim)finish()
}

// The belt belongs to the waist, even when a hand or thigh becomes its
// nearest surface. Fold the tails onto a raised lap about the keeper.
// Blend into the fitted sleeve only above the underarm seam.
export function pose(cut,ref,frame,body,positions,item){
  const joint=(f,name)=>new Vector3().fromArray(f.joints,3*body.jointNames.indexOf(name))
  const spine=joint(ref,'spine_03'),pivot=joint(frame,'spine_03')
  const bone=4*body.jointNames.indexOf('spine_03')
  const rotate=new Quaternion().fromArray(frame.rotations,bone)
    .multiply(new Quaternion().fromArray(ref.rotations,bone).invert())
  const unit=(joint(ref,'neck_01').y-spine.y)/356
  const bend=side=>{
    const arm=joint(frame,'lowerarm_'+side).sub(joint(frame,'upperarm_'+side)).normalize()
    const thigh=joint(frame,'calf_'+side).sub(joint(frame,'thigh_'+side)).normalize()
    return {lower:smooth((-arm.y-.49)/.49),sit:smooth((thigh.y+.82)/.74)}
  }
  const left=bend('l'),right=bend('r'),p=new Vector3(),current=new Vector3()
  const end=-83-3*(item.regions.whole.fit.length-100)
  for(let i=0;i<positions.length;i+=3){
    p.fromArray(cut.positions,i).sub(spine).divideScalar(unit)
    const sign=p.x<0?-1:1,x=sign*p.x
    const {lower,sit}=sign>0?left:right
    const weight=max(lower,sit)*smooth((221-p.y)/97)*smooth((240-x)/37)
    if(!weight)continue
    const front=smooth((p.z+38)/115),lap=sit*smooth((86-p.y)/170)*front
    const tail=max(0,end-p.y)
    const angle=sit*(sign<0?.79:1.44)
    // The side seam compresses under the falling arm while the stiffer
    // fronts bridge the ribcage. Preserve the spacing of both zipper tapes.
    const pinch=lower*smooth((x-87)/112)*bell((p.z+28)/76)
    p.x+=sign*(12*lap-42*pinch)
    p.z+=lap*(34+tail*sin(angle))+pinch*14
    p.y+=lap*(44+tail*(1-cos(angle)))
    p.multiplyScalar(unit).applyQuaternion(rotate).add(pivot)
    current.fromArray(positions,i).lerp(p,weight).toArray(positions,i)
  }
}
