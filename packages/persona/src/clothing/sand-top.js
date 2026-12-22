import {Vector3} from 'three'
import {bodyColliders} from './cloth-contact.js'
import {shoulderHeight} from './jacket-builder.js'
import {grid,mix,smooth,bell,crease,settle,snap,tape} from './sand-finish.js'

const {sin,cos,PI,sqrt}=Math
// Quarter pattern at the fitting waist, in mm. The upper half turns into
// a set-in sleeve. Each armhole course is also the first sleeve course.
export function sandTop(b,body,frame,item){
  const joint=name=>new Vector3().fromArray(frame.joints,body.jointNames.indexOf(name)*3)
  const {whole,sleeves,cuffs}=item.regions
  const mm=(joint('neck_01').y-b.waist)/329
  const ease=whole.fit.ease*.86+whole.fit.offset-3
  const crown=shoulderHeight(body,frame,b.waist,mm)+5
  const panels=[],finish=[]
  const n=48,low=42,cap=42,neck=21,m=low+cap
  for(const sign of [-1,1]){
    const suffix=sign>0?'_l':'_r'
    const arm=joint('upperarm'+suffix),elbow=joint('lowerarm'+suffix),wrist=joint('hand'+suffix)
    const shoulder=sign*arm.x/mm
    for(const face of [1,-1]){
      const front=face>0,flip=sign!==face
      const torso=grid(b,'jersey',n,m,(u,v,i,j)=>{
        const a=u*PI*.5,r=sin(a)
        const hem=20-8*r*r-(front?0:8*cos(a))-(whole.fit.length-100)*2.6
        const h=mix(hem,205,Math.min(j/low,1))
        const t=Math.max(0,(j-low)/cap)
        const span=114+48*Math.pow(Math.max(0,h/205),2.5)+ease
        const mid=48-33*smooth(h/190)
        const tip=front?142+26*bell((h-143)/65):-41-37*smooth(h/207)
        const flat=front?2.35+1.66*bell((h-143)/51):2.65
        const depth=sqrt(1-r**flat)
        const base=new Vector3(r*span,h,mix(mid,tip+face*ease,depth))
        if(j>low){
          const k=Math.min(1,i/neck)*PI*.5,l=Math.max(0,(i-neck)/(n-neck))
          const x=76*sin(k)+l*(shoulder-76)
          const y=mix(329,crown-3,l)-(front?54:17)*cos(k)
          const z=6+face*(front?91:68)*cos(k)
          // Round the shoulder across the grain. The two shoulder edges
          // meet tangentially and taper down to the underarm seam.
          const lift=mix(t,sin(t*PI*.5),.38+.62*smooth(u/.45))
          const sleeve=smooth((u-.46)/.54)
          const curve=mix(lift,.5-.5*cos(PI*t),sleeve)
          base.x=mix(base.x,x,t)-9*sin(PI*t)*sleeve
          base.y=mix(h,y,curve)
          base.z=mix(base.z,z,t)+face*sin(PI*t)*mix(9,48+ease*.45,sleeve)
        }
        return new Vector3(sign*base.x*mm,b.waist+base.y*mm,base.z*mm)
      },flip)
      torso.fold=(u,v,p)=>{
        const h=(p.y-b.waist)/mm,x=p.x/mm
        const pull=h-122+3*sin(x/62)+7*u
        const side=h-36-65*u+sign*5
        return smooth((h-24)/23)*(
          (front?2.6:1.1)*crease(pull/7)*bell(u/.36)
          +bell((u-.68)/.22)*(2.5*crease(side/8)+1.85*crease((side+21)/7))
          +4.8*bell((h-299)/31)*crease((Math.abs(x)-126+.37*(h-310))/7)
          +1.45*bell((h-308)/22)*crease((Math.abs(x)-98-.56*(h-304))/6))
      }
      panels.push(torso)
      const tip=shoulder+19+(sign*wrist.x/mm-shoulder)*sleeves.fit.length*.01
      const join=tip-23*cuffs.fit.length*.01
      const count=132
      const sleeve=grid(b,'sleeves',cap,count,(u,v,i,j)=>{
        const root=torso[low+i][n].p
        if(!j)return root.clone()
        const a=u*PI,c=-cos(a),s=sin(a)
        const x=mix(sign*root.x/mm,join,v)
        const t=(x-shoulder)/(sign*wrist.x/mm-shoulder)
        const center=arm.clone().lerp(elbow,Math.min(1,t*2)).lerp(wrist,Math.max(0,2*t-1))
        const fullness=2+ease*.33+sleeves.fit.ease*.42
        const ry=31+17*bell(t/.2)+5*bell((t-.58)/.18)-8*smooth((t-.73)/.24)
        const rz=32+10*bell(t/.2)+2*bell((t-.58)/.18)-7*smooth((t-.73)/.24)
        const blend=smooth(v/.22)
        const y=center.y+mm*((ry+fullness)*c-5*sin(t*PI)+3*bell((t-.14)/.17))
        const z=center.z+face*mm*(rz+fullness)*s
        return new Vector3(sign*x*mm,mix(root.y,y,blend),mix(root.z,z,blend))
      },!flip)
      sleeve.fold=(u,v,p)=>{
        const a=u*PI,c=-cos(a),s=sin(a)
        const x=sign*p.x/mm,phase=x+sign*5+14*c+9*s*sin(7*v)+6*sin(3*a+v*9)
        const upper=x-36*c+sign*6+6*s
        const roll=x+12*sin(2*a+sign+9*v)+5*c+sign*3
        return smooth(v/.07)*smooth((1-v)/.038)*(
          6.4*crease((upper-216)/7.7)*bell((u-.48)/.42)
          +3.2*crease((x-19*c-186)/7)*bell((u-.32)/.36)
          +3.85*crease((x-27*c-269+sign*6)/9)*bell((u-.42)/.26)
          +bell((v-.52)/.12)*(1.3*sin(phase*.223)+.65*sin(phase*.38+3*a))
          +bell((v-.94)/.136)*(2.38*sin(roll*.196)+1.15*sin(phase*.31+5*a)))
      }
      panels.push(sleeve)
      const cuff=grid(b,'cuffs',cap,7,(u,v,i)=>{
        const root=sleeve[count][i].p
        const p=new Vector3(sign*tip*mm,wrist.y-25*mm*cos(PI*u),wrist.z+face*28*mm*sin(PI*u))
        return root.clone().lerp(p,v)
      },!flip)
      panels.push(cuff)
      finish.push(()=>{
        const side=flip?-1:1
        // The raised arms screen the side panels from ambient light.
        for(const row of torso)for(const [i,v] of row.entries()){
          const h=(v.p.y-b.waist)/mm
          const shade=.43*smooth((i-25)/19)*bell((h-188)/96)
            +.27*bell((h-89)/31)*bell(i/20)+.16*bell((h-35)/3)
          b.occlusion[v.id]=Math.min(.78,b.occlusion[v.id]+shade)
        }
        for(const [j,row] of sleeve.entries())for(const [i,v] of row.entries()){
          const shade=(.28+.36*bell(j/26))*(1-smooth(i/(cap*.57)))
          b.occlusion[v.id]=Math.min(.82,b.occlusion[v.id]+shade)
        }
        tape(b,'hem',torso[0],15,side)
        tape(b,'hem',torso[m].slice(0,neck+1),9,-side)
        tape(b,'hem',cuff.at(-1),5,side)
        tape(b,'seams',sleeve[count],2,side,false)
        tape(b,'seams',torso.slice(low).map(row=>row[n]),1.25,side,false)
        tape(b,'seams',torso.slice(3,m).map((row,j)=>{
          const f=22+10*smooth((j-18)/32)-1.5*smooth((j-59)/17)
          const a=row[Math.floor(f)],c=row[Math.ceil(f)]
          return {p:a.p.clone().lerp(c.p,f%1),normal:a.normal.clone().lerp(c.normal,f%1).normalize()}
        }),1.7,side,false)
        if(front){
          tape(b,'seams',torso[m].slice(neck),2,side,false)
          tape(b,'seams',sleeve.map(row=>row[7]),2,side,false)
          snap(b,torso[m-11][31],.0061)
          snap(b,sleeve[3][cap],.0052)
          snap(b,cuff[3][cap],.0045)
        }
      })
    }
  }
  settle(b,panels,bodyColliders(body,frame)[0].tree,Math.max(.0026,whole.fit.offset*.001))
  for(const fn of finish)fn()
}
