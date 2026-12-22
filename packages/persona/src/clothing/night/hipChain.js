import {Vector3} from 'three'
import {grid,smooth,bell} from '../sand-finish.js'
import {plaidContour} from './plaidMini-waist.js'
import {leather,nickel,wire,spaced,liftFront} from './hipChain-hardware.js'
export {finish} from './hipChain-hardware.js'

export const regions={
  whole:{...leather,color:'#0b0c0f',name:'Back strap',fit:{height:50,offset:3}},
  rings:{...nickel,name:'Rings and studs'},
  links:{...nickel,name:'Chain',fit:{length:100}},
  charms:{...nickel,name:'Moon and star'}
}

const {PI,sin,cos}=Math,tau=2*PI
const front=new Vector3(0,0,1)

function ring(b,name,p,r,w,a=0,tilt=0){
  const path=[]
  const tangent=new Vector3(cos(a),0,-sin(a))
  const axis=new Vector3(sin(a)*cos(tilt),sin(tilt),cos(a)*cos(tilt))
  const up=new Vector3().crossVectors(axis,tangent)
  const along=t=>p.clone().addScaledVector(tangent,r*cos(t)).addScaledVector(up,r*sin(t))
  for(let i=0;i<32;i++)path.push(along(i*tau/32))
  wire(b,name,path,axis,w,10,true,(_,v)=>.06+.2*(1-cos(v))**2)
  return along
}

// Centre each terminal link over its O ring. The long chain follows
// the flared skirt between the anchors, hanging away near the bottom.
function strand(from,to,path){
  const start=from.clone().sub(path(0)),end=to.clone().sub(path(1))
  return u=>path(u).addScaledVector(start,1-smooth(u*4)).addScaledVector(end,smooth(u*4-3))
}

// A curb chain is pressed flatter after twisting. Alternate the angle
// of the links and give both faces a clear opening down to the cloth.
function chain(b,curve,count,thickness,twist=.77){
  const arc=spaced(curve),pitch=arc.length/count
  const centers=[]
  for(let i=0;i<count;i++){
    const p=curve(arc.at((i+.5)/count))
    centers.push(p)
    const t=curve(arc.at((i+1)/count)).sub(curve(arc.at(i/count))).normalize()
    const outward=new Vector3(p.x,0,p.z).normalize()
    const axis=new Vector3().crossVectors(t,outward).normalize()
    axis.applyAxisAngle(t,(i%2 ? twist:-twist)-.09+.12*sin(i*1.4))
    const path=[]
    for(let j=0;j<18;j++){
      const a=tau*j/18
      const v=axis.clone().multiplyScalar(thickness*2.94*sin(a))
      v.addScaledVector(outward,-.49*v.dot(outward))
      path.push(p.clone().addScaledVector(t,(pitch*.5+thickness*1.08)*cos(a)).add(v))
    }
    // Each link shields the next one on its return. The underside of
    // the loop reflects the nearby skirt, the exposed face the studio.
    const depth=path.map(q=>q.clone().sub(p).dot(outward)/thickness)
    const age=.065+.23*(.5+.5*sin(i*19.68+2.31*sin(i*.81)))
    wire(b,'links',path,new Vector3().crossVectors(t,axis),thickness,8,true,(j,v,q)=>{
      const face=q.clone().sub(path[j]).dot(outward)/thickness
      const inside=smooth((.71-depth[j])/1.46)
      const overlap=.46*cos(tau*j/18)**4
      return Math.min(.95,age+overlap+.39*inside+.18*smooth((.6-face)/1.2))
    })
  }
  return centers
}

function charm(b,anchor,mm,moon){
  const root=anchor.clone()
  root.y-=5*mm
  root.z+=1.4*mm
  ring(b,'charms',root,4.4*mm,.89*mm,.71)
  root.y-=7.1*mm
  ring(b,'charms',root,4.3*mm,.97*mm,-.52)
  root.y-=(moon?8:10)*mm
  if(moon){
    // Softly tapered crescent, suspended from the upper horn.
    const p=(u,v)=>{
      const a=(.17-1.15*u)*PI,h=(.31+sin(PI*u)**.7*1.88)*mm
      return new Vector3(root.x-7*mm+cos(a)*(8*mm+h*cos(tau*v)),
        root.y+sin(a)*(7*mm+h*cos(tau*v)),root.z+h*sin(tau*v))
    }
    grid(b,'charms',24,10,p)
  }else{
    const outline=[]
    for(let i=0;i<10;i++){
      const a=i*PI/5+.16,r=(i%2?3.1:7.1)*mm
      outline.push(b.vertex('charms',root.clone().add(new Vector3(sin(a)*r,cos(a)*r,0))))
    }
    for(const sign of [-1,1]){
      const c=b.vertex('charms',root.clone().addScaledVector(front,sign*mm*1.8))
      for(let i=0;i<10;i++)b.tri(c,outline[i],outline[(i+10-sign)%10])
    }
  }
}

export function cut(b,body,frame,item){
  const contour=plaidContour(body,frame,b.waist),mm=contour.unit
  const {offset,height}=item.regions.whole.fit
  const shift=(50-height)*.4
  const drop=(item.regions.links.fit.length-100)*.57
  const at=(angle,d,gap)=>{
    const h=(d+shift)*mm,{x,z}=contour(angle,h)
    const r=(gap+offset-3)*mm
    return new Vector3(x+r*sin(angle),b.waist-h,z+r*cos(angle))
  }
  const left=ring(b,'rings',at(-.247,134,11),16.9*mm,2.04*mm,-.19)
  const right=ring(b,'rings',at(.34,124,11),11.8*mm,1.99*mm,.22)
  const side=ring(b,'rings',at(1.652,120,6.3),7.55*mm,1.54*mm,1.652,.106)
  // A spring-loaded sliding collar closes the front clasp. The rolled
  // cuff sits clear of the adjacent chain link and has a thumb rest.
  const axis=new Vector3(sin(.22),0,cos(.22))
  for(const [from,to,radius] of [[.91,1.42,2.42],[1.51,1.65,2.66]]){
    const path=[]
    for(let i=0;i<=7;i++)path.push(right(from+(to-from)*i/7))
    wire(b,'rings',path,axis,radius*mm,12,false,(_,a)=>.24+.13*(1-cos(a)))
  }
  const pin=right(1.16),catchEnd=pin.clone().lerp(right(PI+1.16),.21)
  wire(b,'rings',[pin,catchEnd],axis,.89*mm,10,false)
  wire(b,'rings',[catchEnd.clone().addScaledVector(front,-1.2*mm),
    catchEnd.clone().addScaledVector(front,1.2*mm)],new Vector3(0,1,0),1.5*mm,10,false)
  // Pull the back strap snug against the waistband underneath the
  // folded tee. The broader end turns around the large front O ring.
  const strap=(u,v,z)=>{
    const a=1.713+u*(tau-.341-1.713)
    const d=120-33*smooth(u*4)+44*smooth((u-.829)/.171)+2.2*sin(PI*u)
    const half=9.5+3.5*smooth(u*12)
    const grip=.82*bell((u-.987)/.006)*bell(v/.39)
    const gap=3.4+4.2*smooth((u-.88)/.09)+.43*sin(a*12)*bell((u-.93)*9)-grip
    return at(a,d+half*v,z*(1-.19*bell(u/.031))+gap)
  }
  const profile=[[0,3.15,.02],[.69,3.1,0],[.74,2.76,.5],[.79,3.1,0],[.91,3.24,0],
    [.98,3.11,.05],[1.03,2.63,.15],[1.04,.68,.21],[1,0,.33],[0,0,.41]]
  for(const sign of [-1,1]){
    const panel=grid(b,'whole',116,profile.length-1,(u,v,i,j)=>{
      const [x,z]=profile[j]
      return strap(u,sign*x,z)
    },sign>0)
    for(const [j,row] of panel.entries())for(const [i,{id}] of row.entries()){
      // The turned welt shelters the leather directly beneath it.
      const recess=.44+.034*smooth(profile[j][0])+.21*bell((1-i/116)/.022)
      b.occlusion[id]=1-(1-profile[j][2])*(1-recess)
    }
  }
  for(const end of [0,1]){
    const dir=end?1:-1
    grid(b,'whole',12,6,(u,v)=>{
      const a=(u-.5)*PI
      const p=strap(end,v*2-1,2.5+sin(a)*2.45)
      p.x+=dir*mm*cos(a)*(end?5:1.4)
      p.z+=mm*cos(a)*(end?1.3:5)
      return p
    },end===1)
    const stud=strap(end-dir*(end ? .013:.023),0,end?3.5:3.1)
    const a=end?-.36:1.815
    grid(b,'rings',16,6,(u,v)=>{
      const r=mm*2.76*cos(1.56*v),h=mm*1.48*sin(1.56*v)
      return new Vector3(stud.x+cos(a)*cos(tau*u)*r+sin(a)*h,
        stud.y+sin(tau*u)*r,stud.z-sin(a)*cos(tau*u)*r+cos(a)*h)
    })
  }
  const cross=strand(left(-.12),right(PI+.25),u=>at(-.167+.452*u,136-9*u+7*sin(PI*u),12))
  const centers=chain(b,cross,8,1.72*mm,.54)
  charm(b,centers[3],mm,true)
  charm(b,centers[6],mm,false)
  chain(b,strand(right(.51),side(PI+.45),u=>at(.392+1.196*u,118+u-8*sin(PI*u)-22*bell((u-.34)/.22),
    11.9-5.4*smooth((u-.12)/.3))),19,1.61*mm)
  chain(b,strand(right(-1.44),side(-1.69),u=>{
    // The unsupported run hangs almost straight at the front before
    // curving around the hip. It passes between two folds at the hem.
    const sag=sin(PI*u)
    const a=.34+.683*smooth(u)+.629*u**2.87-.152*sag*sag-.083*bell((u-.748)/.143)
      +.171*bell((u-.535)/.195)
    const d=136-9*u+(144+5*sag*sag+drop)*sag+32*sag**3*(1-sag*sag)
    return at(a,d,8.4+1.85*smooth((d-172)/74)-1.9*smooth((u-.87)/.059)-.43*bell((u-.939)/.026))
  }),54,1.46*mm)
}

export function pose(cut,ref,frame,body,positions){
  liftFront(cut,ref,frame,body,positions,11,1.4,39)
}
