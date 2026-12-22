import {CatmullRomCurve3,Vector3} from 'three'
import {grid,mix,smooth,bell,crease,settle,tape} from '../sand-finish.js'
import {shoulderHeight} from '../jacket-builder.js'
import {waistHeight} from '../pattern-fit.js'
import {bodyColliders} from '../cloth-contact.js'
export {finish} from './laceTie-flower.js'

const lace={fabric:'lace',color:'#100d10',material:{roughness:.79,laceScale:7,laceDensity:.62,opacity:1}}
export const regions={
  whole:{name:'Whole',fabric:'jersey',color:'#181518',fit:{ease:0,length:100}},
  lining:{name:'Gathered lining',fabric:'jersey',color:'#100f11',material:{roughness:.74}},
  panels:{name:'Rose lace',...lace,material:{...lace.material,laceDensity:.74}},
  sleeves:{name:'Sleeves',...lace},
  cuffs:{name:'Bell cuffs',...lace,fit:{length:100}},
  edging:{name:'Binding',fabric:'jersey',color:'#131113'},
  ties:{name:'Rouleau ties',fabric:'jersey',color:'#151214',fit:{length:100}}
}
const {sin,cos,PI,abs,max,min}=Math
const cuffSpan=fit=>109*min(1.8,max(.32,fit.length*.01))

// Narrow fabric tubes with a continuous frame through each bend.
function cord(b,path,radius,segments,aspect=1,closedEnd=false){
  const spline=new CatmullRomCurve3(path)
  const {normals,binormals}=spline.computeFrenetFrames(segments,false)
  const spine=spline.getSpacedPoints(segments)
  const rows=grid(b,'ties',8,segments,(u,v,i,j)=>spine[j].clone()
    .addScaledVector(normals[j],radius*aspect*cos(u*PI*2))
    .addScaledVector(binormals[j],radius*sin(u*PI*2)))
  if(closedEnd){
    const end=spine[segments]
    const ring=rows[segments]
    const id=b.vertex('ties',end,0,ring[0].v)
    for(let i=0;i<8;i++)b.tri(id,ring[i].id,ring[i+1].id)
  }
}

export function cut(b,body,frame,item){
  const joint=key=>new Vector3().fromArray(frame.joints,body.jointNames.indexOf(key)*3)
  const mm=(joint('neck_01').y-b.waist)/329
  const {whole,cuffs,ties}=item.regions
  const ease=min(16,max(-6,whole.fit.ease))*.62
  const length=min(1.6,max(.35,whole.fit.length/100))
  const crown=shoulderHeight(body,frame,b.waist,mm)+4
  const tree=bodyColliders(body,frame)[0].tree
  const panels=[],finish=[],center=[]
  // Each quarter panel runs from its pointed hem through the gathered
  // underbust to the shoulder. The lower edge of the lining is a full course.
  const n=40,neck=21,under=22,pit=44,cap=28,top=pit+cap
  for(const side of [-1,1]){
    const suffix=side>0?'_l':'_r'
    const shoulder=joint('upperarm'+suffix),elbow=joint('lowerarm'+suffix),wrist=joint('hand'+suffix)
    const pivot=side*shoulder.x/mm
    for(const face of [1,-1]){
      const front=face>0,flip=side!==face
      const torso=grid(b,'panels',n,top,(u,v,i,j)=>{
        const r=sin(u*PI*.5)
        const point=front?1-smooth(u/.965):0
        const hem=59-length*(59+(front?82*(1-u)**1.94:20*cos(u*PI*.5)))
          +.82*sin(PI*12*u)*(front?1:-1)
        const gather=55+(front?83*point:-5*(1-u))
        const arch=193-(front?46*point:0)
        const h=j<=under?mix(hem,gather,j/under):mix(gather,arch,min(1,(j-under)/(pit-under)))
        const peak=bell((h-143)/52)
        const span=116+39*smooth((h-61)/147)+ease+15*smooth((36-h)/37)
        const roll=front?smooth((12-h)/86)*bell(u/.215):0
        const centerGap=front?(49+2.8*side*sin(6*j/under)+1.45*cos(13*j/under))
          *Math.pow(max(0,1-j/under),.75):0
        const x=r*span+(1-r)*centerGap
        const mid=48-34*smooth(h/185)
        const depth=front?144+32*peak-18*smooth((h-146)/57)-7*smooth(-h/61)
          -21*bell(x/33)*smooth((h-70)/59):-40-40*smooth(h/209)
        const p=new Vector3(x,h,mix(mid,depth+face*ease,Math.sqrt(1-r**(front?2.44+1.54*peak:2.62))))
        // Asymmetric bias stretch twists one free point a little farther
        // forward. The two rolled edges separate in profile as they drop.
        if(roll){
          p.x+=roll*(1.7*sin(27*u)-side*1.6)
          p.y-=roll*side*1.85
          p.z+=roll*(19+side*8+4*cos(24*u))
        }
        if(j>pit){
          const t=(j-pit)/cap,q=min(i/neck,1),l=max((i-neck)/(n-neck),0)
          const shoulderY=mix(326,crown,l)-(front?167*(1-q**1.58):30*cos(q*PI*.5))
          const shoulderX=106*(front?q+.055*sin(PI*q)**2:sin(PI*.5*q))+(pivot-106)*l
          const shoulderZ=5+face*(front?(139+17*sin(q*PI))*cos(q**1.15*PI*.5):71*cos(q*PI*.5))
          const outer=smooth((u-.52)/.48)
          p.x=mix(x,shoulderX,t)-7*sin(PI*t)*outer
          p.y=mix(h,shoulderY,mix(sin(t*PI*.5),.5-.5*cos(PI*t),outer))
          p.z=mix(p.z,shoulderZ,t)+face*sin(PI*t)*mix(8*q,46+ease,outer)
        }
        return new Vector3(side*p.x*mm,b.waist+p.y*mm,p.z*mm)
      },flip)
      torso.fitWeight=(u,v)=>(front ? .82-.6*bell(u/.22)*smooth((v-.12)/.15):.84)
        *(.3+.7*smooth(v/.135))
      torso.fold=(u,v,p)=>{
        const h=(p.y-b.waist)/mm,x=abs(p.x)/mm
        const waist=(1.65*crease((h-27+14*u-5*side)/6)+
          4.4*crease((h-6+6*u)/7))*bell((u-.97)/.4)
        if(!front)return waist
        // From a tight knot the cross-grain relaxes into a fan of folds.
        const fan=(.19+1.06*smooth(x/14))*bell((x-30)/56)*bell((h-142)/58)
          *(.48+.52*bell(x/40))
        const d=h-144+side*(.9+1.3*sin(.085*x))
        const armhole=2.4*crease((h-214+1.46*(x-111))/6)*bell((u-.64)/.17)
        return waist+armhole+fan*(
          6.2*crease((d+.54*x+4)/(2.3+.052*x))+
          6.4*crease((d+.29*x+1.8)/(2.2+.043*x))+
          5.6*crease((d+(.025+.028*side)*x-1+.76*sin(.13*x))/(2.43+.045*x))+
          6.1*crease((d-.27*x-5)/(2.6+.055*x))+
          4.2*crease((d-.56*x-9)/(3.5+.055*x)))
      }
      panels.push(torso)

      // The armhole and sleeve share their seam. The lower run of the cuff
      // drops further than the top and gathers into small free scallops.
      const end=side*wrist.x/mm+47
      const seam=end-cuffSpan(cuffs.fit)
      const count=76,flare=23
      const sleeve=grid(b,'sleeves',cap,count,(u,v,i,j)=>{
        const root=torso[pit+i][n].p
        if(j===0)return root.clone()
        const x=mix(side*root.x/mm,seam,v)
        const t=(x-pivot)/(side*wrist.x/mm-pivot)
        const axis=shoulder.clone().lerp(elbow,min(1,2*t)).lerp(wrist,max(0,2*t-1))
        const radius=35+15*bell(t/.22)+4*bell((t-.59)/.14)-7*smooth((t-.69)/.26)+ease*.39
        const turn=smooth(v/.18)
        return new Vector3(side*x*mm,mix(root.y,axis.y-mm*(radius*cos(u*PI)+9+5*max(0,cos(u*PI))),turn),
          mix(root.z,axis.z+face*mm*radius*sin(u*PI),turn))
      },!flip)
      sleeve.fitWeight=(u,v)=>(.16+.62*smooth(u/.55))*smooth(v/.16)
      sleeve.fold=(u,v,p)=>{
        const x=abs(p.x)/mm
        const q=cos(u*PI)
        return 2.4*crease((x-217+35*q)/8)+2.15*crease((x-401-31*q+6*side)/7)
          +2*crease((x-383-19*q)/7)+1.25*crease((x-415-34*q)/6)
          +1.75*crease((x-519+13*q)/8)+1.25*crease((x-501+17*q)/8)
      }
      const cuff=grid(b,'cuffs',cap,flare,(u,v,i,j)=>{
        const root=sleeve[count][i].p
        if(j===0)return root.clone()
        const a=u*PI,c=cos(a),s=sin(a),drop=.5+.5*c
        const ruffle=4.2*cos(6*a)+2.7*cos(9*a+face*side*s)
        const x=end-31*drop+2.4*cos(8*a)*s+6*face*s*drop+2*s*s
        const thumb=front?bell((c+.41)/.46)*s:0
        const target=new Vector3(side*x*mm,
          wrist.y-mm*(c*(27+ruffle*s)+drop*75+6),wrist.z+face*mm*(s*(46+ruffle)+thumb*38))
        const p=root.clone().lerp(target,v)
        p.y+=mm*sin(v*PI)*(-18*drop+3*cos(a*4))
        // The forward half opens over the base of the thumb. Allow extra
        // course length here so the palm can emerge without a trapped lip.
        p.z+=mm*face*sin(v*PI)*(s*(7*cos(4*a)+5)-thumb*6)
        return p
      },!flip)
      panels.push(sleeve,cuff)
      finish.push(()=>{
        const dir=flip?-1:1
        // Match lining contours to the settled, ruched lace surface. A
        // separate backing keeps the bodice opaque through every opening.
        const liningTop=u=>front?top-(cap+10)*smooth((u-.186)/.815):pit-1-9*smooth((u-.48)/.52)
        const lining=grid(b,'lining',n,40,(u,v,i)=>{
          const stop=liningTop(u)
          const j=mix(under,stop,v),a=torso[Math.floor(j)][i],d=torso[Math.ceil(j)][i]
          return a.p.clone().lerp(d.p,j%1).addScaledVector(a.normal,-.0016)
        },flip)
        for(const [j,row] of lining.entries())for(const [i,{id}] of row.entries()){
          const stop=liningTop(i/n)
          const base=torso[Math.round(mix(under,stop,j/40))][i]
          const underarm=smooth((i/n-.66)/.34)
          b.occlusion[id]=min(.93,.07+1.1*b.occlusion[base.id]+.23*underarm)
        }
        // Turn the lining under the lace along the rounded lower armhole.
        const dart=lining[40].map(({p},i)=>({
          p,normal:torso[Math.round(liningTop(i/n))][i].normal
        }))
        tape(b,'lining',front?dart.slice(9):dart,3.5,-dir,false,.4)
        for(const [j,row] of torso.entries())for(const [i,{p,id}] of row.entries()){
          const lateral=b.uv[row[n].id*2]-b.uv[id*2]
          b.uv[id*2]=.073-1.08*lateral+.022*smooth((j-under)/21)
          b.uv[id*2+1]=p.y-b.waist
          const band=.36*bell((j-under)/2.2)+.25*bell((i-n)/2.5)+.22*bell(j/2.5)
          const dartShade=.41*bell((j-liningTop(i/n))/2)*smooth((i/n-.36)/.22)
          const knot=front ? .4*bell(i/5)*bell((j-under)/8):0
          b.occlusion[id]=min(.88,1.22*b.occlusion[id]+band+knot+dartShade)
        }
        for(const piece of [sleeve,cuff])for(const [j,row] of piece.entries())for(const [i,{p,id}] of row.entries()){
          const arc=piece===sleeve ? .113:mix(.113,.206,j/flare)
          b.uv[id*2]=side*p.x*1.124+.003
          b.uv[id*2+1]=1.73*(i/cap-.7)*arc
          const seamShade=.64*bell(i/6)+.37*bell((j-(piece===sleeve?count:0))/2)
          b.occlusion[id]=min(.86,b.occlusion[id]+seamShade)
        }
        tape(b,'edging',torso[0],5.1,dir)
        // Open picots run the hem and follow each contour of the bell.
        const picots=(rim,axis)=>{
          const n=rim.length-1
          grid(b,'edging',n*7,2,(u,v)=>{
            const q=u*n,a=rim[Math.floor(q)],d=rim[Math.ceil(q)]
            const p=a.p.clone().lerp(d.p,q%1)
            const rise=(v-1)*1.45+(3.3+.63*sin(1.71*q))*sin(PI*q)**2
            return p.addScaledVector(axis,rise*mm)
          },!flip)
        }
        picots(torso[0],new Vector3(0,-1,0))
        tape(b,'edging',torso[top].slice(0,neck+1),5.4,-dir)
        tape(b,'edging',torso[under],6.5,dir)
        if(front)tape(b,'edging',torso.map(row=>row[n]).slice(0,pit+1),3.4,dir,false)
        tape(b,'edging',sleeve[count],5,dir)
        tape(b,'edging',sleeve[0],3.9,dir,false)
        if(front)tape(b,'edging',sleeve.map(row=>row[0]),5.5,-dir)
        // Picot trim, with small linked loops over the free edge of the bell.
        const rim=cuff[flare]
        tape(b,'edging',rim,2.6,-dir,false)
        picots(rim,new Vector3(side,0,0))
        if(!front)return
        tape(b,'edging',torso.slice(0,under+1).map(row=>row[0]),5.7,-dir)
        center.push(torso[under][0].p)
        // The two neckline straps span the hollow above the gathered V.
        // Sample the chest to follow its slope all the way to the shoulder.
        const lip=torso[top],edge=lip[14].p
        const strap=lip[0].p.clone().add(new Vector3(side*5,26,-8).multiplyScalar(mm))
        const at=t=>{
          const p=strap.clone().lerp(edge,t)
          p.y+=mm*3.8*sin(PI*t)
          for(let pass=0;pass<3;pass++){
            if(!tree.closest(p.x,p.y,p.z,.05,null)||tree.nz<.45)break
            const distance=tree.dx*tree.nx+tree.dy*tree.ny+tree.dz*tree.nz
            p.z+=((6+4*(1-t))*mm-distance)/tree.nz
          }
          return p
        }
        const link=at(0)
        cord(b,[link,at(.24),at(.48),at(.66),at(.84),edge],3.3*mm,22,1.24)
        const cross=link.clone().lerp(lip[0].p,.19)
        cord(b,[cross,lip[6].p],1.54*mm,9)
        cord(b,[at(.62),lip[8].p],2.45*mm,9,1.25)
        cord(b,[link,lip[2].p],2.9*mm,8)
        const bridge=link.clone()
        bridge.x=0
        cord(b,[lip[0].p,link,bridge],2.7*mm,12)
      })
    }
  }
  settle(b,panels,tree,.004)
  for(const fn of finish)fn()
  const knot=center[0].clone().lerp(center[1],.5)
  for(const side of [-1,1]){
    const point=(x,y,z)=>knot.clone().add(new Vector3(side*x,y,z).multiplyScalar(mm))
    const drop=min(1.7,max(.35,ties.fit.length/100))
    cord(b,[point(0,4,1),point(9,-16,6),point(12,-52,5),point(13,-70+3*side,7),
      point(16,-82+3*side,15),point(20,-77+3*side,22),point(21,-64,23),point(17,-29,13),point(11,-10,4),
      point(3,2,5)],2.18*mm,54)
    cord(b,[point(1,0,4),point(6,-18*drop,8+side),point(7,-57*drop,10+3*side),
      point(8+.55*side,-92*drop,5+2*side),point(7-.5*side,-106*drop,6+3*side),
      point(10,-123*drop,5+2*side),point(13,(-140-2*side)*drop,3+3*side)],2.45*mm,42,1,true)
    cord(b,[point(5,5,0),point(7,3,5),point(5,2,9),point(-3,-3,10),
      point(-6,-4,4),point(-3,-3,-1)],3.8*mm,18,1.32)
  }
}

// Let the longer underarm side of a bell swing down as the forearm drops.
// Reorient the extra cloth before projection so the trim clears the thigh,
// instead of wedging the fan between the hand and the leg.
export function pose(cut,ref,frame,body,p,item){
  const joint=(model,key)=>new Vector3().fromArray(model.joints,body.jointNames.indexOf(key)*3)
  const waist=waistHeight(ref)
  const mm=(joint(ref,'neck_01').y-waist)/329
  const length=cuffSpan(item.regions.cuffs.fit)
  const arm=side=>{
    const origin=joint(ref,'hand_'+side)
    const hand=joint(frame,'hand_'+side)
    const axis=hand.clone().sub(joint(frame,'lowerarm_'+side)).normalize()
    const thigh=joint(frame,'thigh_'+side),leg=joint(frame,'calf_'+side).sub(thigh)
    const span=leg.x**2+leg.z**2
    const bent=smooth((span/max(.0001,leg.lengthSq())-.48)/.44)
    const wrist=hand.clone().sub(thigh)
    const t=min(1,max(0,(wrist.x*leg.x+wrist.z*leg.z)/max(span,.0001)))
    const off=Math.hypot(wrist.x-t*leg.x,wrist.z-t*leg.z)/mm
    const gap=(wrist.y-t*leg.y)/mm
    const lap=bent*smooth((gap-76)/39)*smooth((265-gap)/79)*smooth((178-off)/62)
    return {origin,hand,axis,drop:smooth((-axis.y-.18)/.78),leg,thigh,span,lap,bent}
  }
  const left=arm('l'),right=arm('r')
  if(!(left.drop||right.drop||left.bent||right.bent))return
  const lateral=left.thigh.clone().sub(right.thigh)
  lateral.y=0
  lateral.normalize()
  const r=new Vector3(),rest=cut.positions
  for(let i=0;i<p.length;i+=3){
    const side=rest[i]>0?1:-1
    const {origin,hand,axis,drop,leg,thigh,span:along,lap,bent}=side>0?left:right
    // Gather the pointed fronts above a raised lap. Blend through the
    // binding in pattern space so the turned edge follows the lace.
    if(bent&&rest[i+1]<waist&&rest[i+2]>64*mm){
      const rise=bent*smooth((waist-rest[i+1])/(74*mm))*smooth((rest[i+2]/mm-64)/51)
      p[i+1]+=mm*15*rise
    }
    const span=(abs(rest[i])-abs(origin.x))/mm+length-47
    if(span<=0||!(drop||lap))continue
    const free=smooth(span/(length-11))
    const extra=smooth(((origin.y-rest[i+1])/mm+3)/110)
    const hang=drop*extra*free
    if(!hang&&!lap)continue
    r.fromArray(p,i).sub(hand)
    r.addScaledVector(axis,-r.dot(axis))
    p[i]-=.51*hang*r.x
    p[i+1]-=hang*(.51*r.y+mm*48)
    p[i+2]-=.37*hang*r.z
    // As the hand settles beside the hip, fold the inside of the bell
    // over the thigh instead of squeezing its far corner into the seam.
    if(drop&&bent<1){
      const height=(p[i+1]-thigh.y)/mm
      const x=(p[i]-thigh.x)/mm,z=(p[i+2]-thigh.z)/mm
      const across=side*(x*lateral.x+z*lateral.z)
      const depth=abs(z*lateral.x-x*lateral.z)
      const reach=drop*(1-bent)*smooth(span/9)*smooth(extra/.21)
        *smooth(across/53)*smooth((154-across)/36)
        *smooth((174-abs(height))/81)*smooth((97-depth)/40)
      const fold=92-.16*height-across
      const lift=side*mm*reach*.5*(fold+Math.hypot(fold,8))
      p[i]+=lateral.x*lift
      p[i+2]+=lateral.z*lift
    }
    if(!lap)continue
    // Gather the free corner back toward the elbow as the palm rests.
    const pull=lap*free*extra*mm*length*.52
    p[i]-=axis.x*pull
    p[i+1]-=axis.y*pull
    p[i+2]-=axis.z*pull
    // A hand resting on a bent knee can turn the free hem into the lap.
    // Let the fan pool over the thigh before fine surface projection.
    const x=p[i]-thigh.x,z=p[i+2]-thigh.z
    const t=min(1,max(0,(x*leg.x+z*leg.z)/along))
    const across=Math.hypot(x-leg.x*t,z-leg.z*t)/mm
    const floor=thigh.y+leg.y*t+mm*(148-30*t-.0032*across*across)
    const lift=floor-p[i+1]
    p[i+1]+=lap*smooth((132-across)/51)*(.5*lift+.5*Math.hypot(lift,.007))
  }
}
