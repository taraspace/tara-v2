// A drop-shoulder jumper. Draft in millimetres above the fitted waist. The
// welt can be hitched up at the front without changing the armhole or neck.
import {Quaternion,Vector3} from 'three'
import {mix,smooth,bell,crease} from '../sand-finish.js'
import {shoulderHeight} from '../jacket-builder.js'
export {finish} from './knitCrew-yarn.js'

const {abs,sin,cos,PI,sqrt,max,min}=Math
const yarn=(name,fit={},rib=false,bend=41)=>({
  name,fit,fabric:'wool',color:rib?'#343737':'#393c3c',
  physical:rib?{weight:595,bend:64,friction:77,thickness:6.4}:{weight:480,bend,thickness:5.2},
  material:{woolGradient:false,woolRepeat:rib?12:10,woolCourse:rib?4.6:5.15,
    woolFuzz:.15,woolHeather:.95,weaveContrast:rib ? .94 : .92,weaveNormalStrength:rib ? .72 : .66,roughness:.96}
})
export const regions={
  whole:yarn('Whole',{ease:0,height:0}),body:yarn('Body',{},false,55),
  neck:yarn('Crew neck',{},true),welt:yarn('Ribbed hem',{},true),
  sleeves:yarn('Sleeves',{length:100,ease:0}),cuffs:yarn('Cuffs',{},true)
}

// Keep the UVs in the knitting directions even across the overhangs. When
// changing from stockinette to rib, keep a separate edge for each material.
function strip(b,name,n,rows,reverse,sample){
  let prev
  for(const r of rows){
    const row=[]
    for(let i=0;i<=n;i++){
      const [p,u,v,shade=0]=sample(r,i/n,i)
      row.push(b.vertex(name,p,u*.001,v*.001))
      b.occlusion[row[i]]=min(.85,shade)
      if(prev&&i){
        if(reverse)b.quad(prev[i-1],row[i-1],row[i],prev[i])
        else b.quad(prev[i-1],prev[i],row[i],row[i-1])
      }
    }
    prev=row
  }
}
const range=n=>Array.from({length:n+1},(_,i)=>i)
const cap=38,neck=22,half=80
// Sample both sides of the turned rib at short intervals. A single
// long inside edge can cut through a moving pleat even when its two
// endpoints clear the skirt. Keep the 13-row NeDO panel correspondence.
const fold=[[.60,-5],[.415,-5],[.23,-5],[.055,-4],[0,.5],[.028,1.5],
  [.11,1],[.26,.4],[.42,0],[.59,.4],[.75,1],[.91,1],[1,0]]
const rib=t=>1.1*cos(2*PI*t)-.23*cos(4*PI*t)

// Fit the shell from measured sections so there is still room for the
// pleated skirt underneath the welt, and bridge across the chest.
function allowances(frame,waist,mm){
  let hip=0,bust=0,rear=0,ribs=0
  const p=frame.positions
  for(let i=0;i<p.length;i+=3){
    const x=abs(p[i])/mm,y=(p[i+1]-waist)/mm,z=p[i+2]/mm
    if(y>70&&y<166&&x<190){
      bust=max(bust,z)
      ribs=max(ribs,x)
    }
    if(y< -160&&y> -230){
      hip=max(hip,x)
      rear=max(rear,-z)
    }
  }
  return {hip:hip-170,bust:bust-166,rear:rear-109,ribs:ribs-151}
}

export function cut(b,body,frame,item){
  const joint=name=>{
    const i=3*body.jointNames.indexOf(name)
    return {x:frame.joints[i],y:frame.joints[i+1],z:frame.joints[i+2]}
  }
  const mm=(joint('neck_01').y-b.waist)/329
  const world=(x,y,z)=>[mm*x,b.waist+y*mm,mm*z]
  const shape=allowances(frame,b.waist,mm)
  const {ease,height}=item.regions.whole.fit,tuck=height/100,extra=.5*ease
  const crown=shoulderHeight(body,frame,b.waist,mm)+12
  const drops=[-1,1].map(sign=>abs(joint(sign>0?'upperarm_l':'upperarm_r').x)/mm+70+extra*.6)
  const under=149,armholes=[[],[]]
  for(const face of [-1,1]){
    const front=face>0
    const neckEdge=(s,t,turn=0)=>{
      const a=s*PI*.5,c=cos(a),r=sin(a)
      const raised=(front?34:20)*c*(1-.94*bell(c/.18))
      const h=crown+6-raised+t*(3+(front?17:11)*c)-3*bell(c/.24)
      const depth=front?107:91
      return world((93-23*t+turn)*r,h+turn*(1-.65*c),5+face*(depth-20*t+turn)*c)
    }
    // A raised rolled lip returns to the inside of the neck.
    strip(b,'neck',neck*2,[[0,0],[.05,1.6],[.14,2.6],[.3,2],[.64,2],[.86,2.6],
      [.98,3],[1.055,2],[1.1,-.5],[1.02,-2],[.69,-2.5],[.33,-2.5],[0,0]],!front,([v,l],u)=>{
      const x=(u-.5)*24
      return [neckEdge(2*u-1,v,l+rib(x)*smooth(v/.12)),12*x,v*26,v>1?.26:.04]
    })
    const waist=(s,v,turn=0)=>{
      const a=s*PI*.5,r=sin(a),c=cos(a)
      // The left front catches just below the hip. The back of the
      // waistband stays down, carrying the weight of the bloused back.
      const low=-207-20*r+c*(front?38*bell((r+.60)/.60)-8*r:-26)
      const hitch=front?75*smooth((c-.13)/.9):0
      const h=mix(low,-154+hitch-6*r*c,tuck)
      const band=48-36*tuck*(front?c:0)
      const y=h+v*band
      // Let the skirt pleats pass the inside return at the fullest
      // part of the seat without widening the straight side edges.
      const corner=9+9*smooth((-y-167)/59)
      const extraWidth=shape.hip*.96+extra*.47+corner*bell((abs(r)-.79)/.2)
      const catchIn=(1-tuck)*(1-v)*smooth((-r-.6)/.37)
      const w=199-.098*(y+190)+extraWidth+6*v-6*tuck-9*catchIn
      const depth=front?149+shape.bust*.36-9*tuck*(1-v):-137+.17*(y+190)-shape.rear-3*v
      const z0=mix(6,38,smooth((y+190)/145))
      const arc=sqrt(max(0,1-abs(r)**2.7))
      // In a half tuck the rib grips higher and closer to the skirt.
      // Turn in the lower courses, retaining ease over the pleat crests.
      const grip=tuck**1.7*(1-smooth((v-.14)/1.03))
      const side=13.1*grip*smooth((abs(r)-.78)/.215)
      const returnEase=.46*grip*max(0,-turn)*smooth((abs(r)-.70)/.27)
      const seat=front?0:19*grip*smooth((c-.51)/.46)
      return [r*(w+turn-side+returnEase),y,mix(z0,depth,arc)+face*turn*c+seat]
    }
    strip(b,'welt',2*half,fold,!front,([v,h],u)=>{
      const x=(u-.5)*60
      const gathering=(1-tuck)*bell((u-.31)/.19)*(front?1:0)
      const shade=.55*smooth((v-.19)*1.26)+(.34+.25*v)*gathering
      return [world(...waist(2*u-1,v,h+rib(x)*smooth((1-v)*10))),x*12,v*49,shade]
    })

    const lower=60
    strip(b,'body',half*2,range(lower+cap),!front,(j,u)=>{
      const s=u*2-1,a=s*PI*.5,r=sin(a),c=cos(a),d=abs(s),sign=s>0?1:-1
      const k=sign>0?1:0
      const [bx,by,bz]=waist(s,1)
      const v=min(1,j/lower),t=max(0,(j-lower)/cap)
      const h=mix(by,under,v)
      const hip=smooth((80-h)/205)
      const w=206+extra+mix(shape.ribs,shape.hip,hip)+22*smooth((h+100)/255)+2*bell((h-151)/40)+3*bell((h-14)/75)
      // Bridge from the high chest to the waist. Allow for the forward
      // bow and downward migration of the knit as it settles.
      const z0=2+23*hip
      const bridge=-.5*bell((h-33)/65)*c*c
      const depth=front?174+shape.bust-6.5*hip+bridge:-76-14*hip-shape.rear*hip
      const z1=mix(z0,depth+face*extra,sqrt(max(0,1-abs(r)**(front?3.1:2.5))))
      const release=smooth(v/.43),wrap=sin(min(1,v/.151)*PI*.5)
      let x=mix(bx,r*w,release),z=mix(bz,z1,release),y=h
      // Gather the excess length above the welt, then let the heavy
      // knit slump down over it. A shallower return shows at the tuck.
      const over=bell(max(0,v-.127)/.154)*wrap,full=sin(v*PI)
      const wave=5*a+.002*h+.4*sin(6*a-h*.01)
      const curl=sin(15*a+.003*h)+.6*sin(24*a+.008*h)
      const foldHeight=13+4*sin(wave)+1.6*curl
      const side=smooth((d-.45)/.55)
      const hitch=(1-tuck)*(front?1:0)*smooth((1-d)/.17)
      const tension=hitch*bell((s+.29)/.34)
      const lift=over*(15+foldHeight*.25-3*tuck-5*side+4*tension)
      const roll=lift+over*curl*1.8+full*(2*sin(wave)+1.3*curl)+2.3*side*full*sin(h*.04+a)
      const pinch=1.55*crease((v-.31-.06*sin(wave))/.085)*side
      x+=(roll+pinch)*r
      // Blouse the front over the rib. Keep the elastic welt close to
      // the upper hip while the back eases gradually into the seat.
      z+=face*(roll+pinch)*c
      z+=(front?10:-4)*over*c*c
      if(!front)z-=c*(16*bell((v-.32)/.21)*full-6*over)
      // Above the hip hitch the wales fan out into a single diagonal
      // fold, while the free side falls straight past the waist.
      const dart=(s+.59+.19*v)/.07
      const pull=7*crease(dart)*bell((v-.32)/.26)*wrap*full*hitch
      z+=pull*c
      x+=pull*r
      y-=over*(foldHeight+3-6*tuck+3*c+6*tension)
      let ao=.62*bell(v/.059)+.21*bell((v-.04)/.039)+.23*tension*bell(v/.16)
      // Front and back share shoulder points and the curved armscye.
      const seam=smooth((d-.59)/.41)
      // A short curved gusset turns the side seam into the sleeve,
      // carrying a little extra length at the bottom of the armhole.
      const pit=bell((h-under)/32)*seam*seam
      const turn=pit*Math.exp((h-under)/9)
      y-=pit*11+turn*6
      x+=sign*(pit*3+turn*6)
      // The side join runs from the rear of the hem into the armhole.
      const join=.665+.335*smooth(v)
      const purl=front?0:full*smooth((1-d)/.06)*bell((join-d)/.023)
      x+=sign*purl*1.8
      z-=purl*2.6
      ao+=purl*.52
      if(j>=lower){
        const f=d*half/neck
        const l=max(0,(d*half-neck)/(half-neck))
        const p=neckEdge(sign*min(1,f),0)
        const sx=mix(p[0]/mm,sign*drops[k],l)
        const sy=mix((p[1]-b.waist)/mm,crown-1,l)+10*sin(PI*l)
        const sz=mix(p[2]/mm,0,l)
        const arc=sin(t*PI),capT=.5-.5*cos(t*PI)
        const span=mix(sin(t*PI*.5),capT,seam)
        x=mix(x,sx,t)-sign*5*arc*seam
        y=mix(y,sy,span)
        const rise=smooth((d-.06)/.3)
        const loft=mix(front?4+rise*24:16+rise*20,79+extra*.4,seam)
        z=mix(z,sz,mix(t*t,t,seam))+face*arc*loft*mix(smooth(t/.58),1,seam)
        if(!front)z-=9*arc*bell((t-.215)/.24)*(1-seam)
        z+=face*((1.8*sin(15*a+.6*t)+3.5*crease((d-.47+.05*t)/.045))+2.5*crease((d-.41-t*.16)/.08))*arc*(1-seam)
        if(d===1)armholes[k][cap+face*(cap-j+lower)]=world(x,y,z)
        ao+=.25*bell((1-t)/.035)*(1-smooth((f-1)/.1))
      }
      ao+=.46*seam*bell((h-121)/93)*(1-smooth(t/.7))
      ao+=.31*seam*bell((h-42)/156)*(1-smooth(t/.42))
      const grain=332*s+11*sin(PI*s)+full*(2.7*sin(7*a)+1.1*sin(18*a+h*.012))+pull*.61
      return [world(x,y,z),grain,v*338+t*200,ao]
    })
  }
  for(const [k,sign] of [-1,1].entries())
    sleeve(b,world,sign,joint,armholes[k],item.regions.sleeves.fit,tuck,mm)
}

function sleeve(b,world,sign,joint,seam,fit,tuck,mm){
  const name=sign>0?'_l':'_r',wrist=joint('hand'+name),elbow=joint('lowerarm'+name)
  const w=sign*wrist.x/mm
  const end=w+69-32*tuck+(fit.length-100)*1.55
  const cuffWidth=57,join=end-cuffWidth,cy=(wrist.y-b.waist)/mm,cz=wrist.z/mm
  const ease=fit.ease*.4
  function cuff(v,u,h){
    const a=(u-.5)*2*PI
    const x=join+v*cuffWidth
    const spread=smooth((x-w+16)/85)
    const radius=31+3*(1-v)+2*bell((v-.14)/.12)+2*sin(a+v*PI)*v
    const roll=2.2*sin(a+2.2*v)+1.6*sin(3*a+1.4*v)
    return world(sign*(x+3*v*sin(2*a+sign)-2*spread*v),cy-3-4*spread+cos(a)*(radius+roll+h+12*spread*max(0,sin(a))),
      cz+17*spread+sin(a)*(42+27*spread+roll+h))
  }
  strip(b,'cuffs',2*cap,fold,sign>0,([v,h],u)=>{
    const x=24*u
    return [cuff(1-v,u,h+rib(x)*smooth((1-v)*10)),x*12,v*cuffWidth,.51*smooth((v-.61)*3)+.58*smooth((.5-v)*2)*(h<0?1:0)]
  })
  const rows=87
  strip(b,'sleeves',2*cap,range(rows),sign<0,(j,u,i)=>{
    const t=j/rows,a=(u-.5)*PI*2,c=cos(a),s=sin(a),v=1-t
    const edge=seam[i]
    // Draft the two sides of the sleeve separately. The crown follows
    // the arm and the weight of the wool draws slack below the elbow.
    const release=smooth(t/.23),gather=smooth(v/(.089-.012*c))
    const low=(1-c)*.5
    const x=join-(join-sign*edge[0]/mm)*v
    const span=sin(PI*t),twist=3*sin(3*a+sign)+4*c
    // Curved tension lines run diagonally from elbow towards the
    // inner seam. Ease at the wrist gathers over the beginning of the cuff.
    const elbowFold=(x-sign*elbow.x/mm+73-53*c+twist+sign*9)/21
    const bend=(x-sign*elbow.x/mm-39+23*c+twist+sign*16)/40
    const wrinkle=(sign<0?34:19)*crease(elbowFold)+8*crease(bend)
    const top=cy+40+6*cos(t*PI)+4*bell((t-.55)/.21)
    const bottom=cy-112+19*t+34*t*t+12*t**5
    const slump=mix(top,bottom,low)
    // Cast the cuff roll on the bias. It turns under the wrist and
    // rises onto the top of the arm without becoming a concentric ring.
    const wristFold=(x-join+48-24*c+twist*.58)/31
    const fold=bell(wristFold*wristFold)*smooth(v/.071)
    const fall=bell((x-join+46)/53)*smooth(v/.061)
    const slack=1.9*sin(6*a+2*t+sign)+1.8*sin(11*a-.3*sign)
    const extra=ease+span*(slack+wrinkle*(.19+.46*s*s))
    const radius=75-23*t+extra
    const z=mix(elbow.z/mm,cz,t)
    const out=world(sign*(x+fall*(5+twist*.14)-span*wrinkle*.34),
      slump+c*extra+fold*(10*c+5+slack*.42)-fall*8*low+span*(2*sin(10*t+2*a+sign)-wrinkle*.33*s*s),
      z+s*(radius+fold*(23+slack)+.55*span*wrinkle))
    const base=cuff(0,u,0)
    const p=out.map((q,i)=>mix(edge[i],i===0?q:mix(base[i],q,gather),i===0?1:release))
    p[1]+=mm*low**5*14*(1-Math.exp(-t/.025))*(1-release)
    const underTurn=.58*bell((wristFold-.96)/.49)+.47*bell((wristFold+1)/.55)
    const shade=.51*low+.48*bell(v/.059)+.62*bell(t/.022)+.72*low*bell(t/.14)+
      (sign<0 ? .86 : .63)*bell((elbowFold+.97)/.83)*(.46+.54*s*s)+.09*bell((bend-1)/.75)+underTurn
    // The larger upper-arm cross section spreads the wales on the
    // exposed face. Redistribute them around the tube, keeping the
    // underarm split and stitch count fixed as it narrows.
    const grain=u*444-4.6*cos(t*PI)*sin(2*a)+span*(2.5*sin(9*t+3*a)+.32*wrinkle*s)+fold*s*4
    return [p,grain,v*421,shade]
  })
}

// A lowered arm traps cloth between the ribs and the upper arm. Blend
// that narrow saddle into the open armhole as the arm rises.
export function pose(cut,ref,frame,body,positions){
  const joint=(model,name)=>new Vector3().fromArray(model.joints,body.jointNames.indexOf(name)*3)
  const delta=name=>{
    const index=body.jointNames.indexOf(name)*4
    return new Quaternion().fromArray(frame.rotations,index)
      .multiply(new Quaternion().fromArray(ref.rotations,index).invert())
  }
  const spine='spine_03',center=joint(frame,spine),rest=joint(ref,spine)
  const q=delta(spine),inverse=q.clone().invert()
  const mm=(joint(ref,'neck_01').y-rest.y)/356
  const local=(name)=>joint(frame,name).sub(center).applyQuaternion(inverse).divideScalar(mm)
  const neutral=(name)=>joint(ref,name).sub(rest).divideScalar(mm)
  const arm=side=>{
    const shoulder=local('upperarm_'+side)
    const axis=local('lowerarm_'+side).sub(shoulder).normalize()
    const origin=neutral('upperarm_'+side)
    const elbow=neutral('lowerarm_'+side),wrist=neutral('hand_'+side)
    const lowered=smooth((-axis.y-.66)/.29)
    const upper=new Quaternion().setFromUnitVectors(elbow.clone().sub(origin).normalize(),axis)
    return {lowered,shoulder,origin,elbow,wrist,upper,hand:local('hand_'+side),
      forearm:local('lowerarm_'+side),lower:inverse.clone().multiply(delta('lowerarm_'+side)),
      palm:inverse.clone().multiply(delta('hand_'+side))}
  }
  const left=arm('l'),right=arm('r')
  if(!left.lowered&&!right.lowered)return
  const p=new Vector3(),r=new Vector3(),d=new Vector3(),e=new Vector3()
  for(let i=0;i<positions.length;i+=3){
    const region=cut.regions[i/3]
    const sign=cut.positions[i]>0?1:-1
    const {lowered,shoulder,origin,elbow,wrist,upper,forearm,lower,palm,hand}=sign>0?left:right
    if(!lowered||region==='neck')continue
    p.fromArray(positions,i).sub(center).applyQuaternion(inverse).divideScalar(mm)
    r.fromArray(cut.positions,i).sub(rest).divideScalar(mm)
    const x=sign*r.x,y=r.y-27,z=r.z
    const armhole=region==='sleeves'||region==='cuffs'
    if(!armhole&&x<93)continue
    d.copy(r).sub(origin).applyQuaternion(upper).add(shoulder)
    if(armhole){
      const elbowWeight=smooth((x-abs(elbow.x)+65)/135)
      const wristWeight=smooth((x-abs(wrist.x)+40)/82)
      d.lerp(e.copy(r).sub(elbow).applyQuaternion(lower).add(forearm),elbowWeight)
      d.lerp(e.copy(r).sub(wrist).applyQuaternion(palm).add(hand),wristWeight)
    }
    const h=d.y-27
    const edge=139+61*smooth((84-h)/262)+5*smooth((-h-183)/73)
    const pinch=edge-sign*d.x
    d.x+=sign*.5*(pinch+sqrt(pinch*pinch+110))
    if(!armhole){
      const across=smooth((x-93)/85)
      const hips=smooth((-y-64)/145)
      const edge=132+76*smooth((65-y)/325)
      const outside=smooth((abs(z+15)-27)/84)
      const target=mix(edge,x,outside)
      const extra=x-target
      e.copy(r)
      e.y+=hips*13
      e.z-=hips*15
      e.x+=sign*hips*3
      e.x-=sign*.5*(extra+sqrt(extra*extra+190))
      // Blend fully into the sleeve before reaching the lowest point
      // of the underarm turn, so both copies of the join move together.
      const weight=smooth((abs(cut.uv[i/3*2])-.18)/.136)*smooth((y-45)/81)
      d.lerp(e,1-weight)
      d.lerp(p,1-across)
    }
    p.lerp(d,lowered).multiplyScalar(mm).applyQuaternion(q).add(center).toArray(positions,i)
  }
}
