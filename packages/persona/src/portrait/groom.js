import * as T from 'three'
import {Surface,PI,TAU,sin,cos,max,abs,pow,smooth,random,lerp,bell} from './surface.js'
import {hairline} from './scalp.js'

function grow(field,crop,a){
  const b=hairline(a,crop)
  const x=sin(a)*cos(b),y=sin(b),z=cos(a)*cos(b)
  const {axis:n,front:f}=field
  const alpha=Math.atan2(x,y*f.y+z*f.z)
  const rho=Math.acos(y*n.y+z*n.z)
  const sample=(distance,slide,out)=>{
    const r=rho-distance*.01
    const k=alpha+slide/(max(.16,sin(r))*92)
    const v=cos(k)*sin(r),w=cos(r)
    const phi=Math.asin(v*f.y+w*n.y)
    const azimuth=Math.atan2(sin(k)*sin(r),v*f.z+w*n.z)
    field.sample(azimuth,phi,out)
  }
  sample.lengthMM=100*rho
  return sample
}

function locks(field,crop,buf,rand){
  // Short, overlapping bands above the continuous combed layer. The curved
  // cross section tapers into the underlying surface at each side and tip.
  const count=crop?34:29
  const q={}
  for(let i=0;i<count;i++){
    const a=(crop?2.39:2.28)*((i+rand())/count-.5)
    const front=max(0,cos(a))
    const top=front*front
    const growAt=grow(field,crop,a)
    const len=(crop?48+67*top:growAt.lengthMM-12)*(.76+.19*rand())
    const start=(crop ? .25 : 1.32)+rand()*11
    const width=(2.81+rand()*4.27)*(crop ? .86+top*.33 : 1.0)
    const shade=.89+.32*rand()
    const height=(.57+rand()*.92)*(crop ? .57+top*1.64 : .57+.2*front)
    const seed=rand()
    const dx=(rand()-.5)*7.23
    const m=30,n=4
    for(let j=0;j<=m;j++){
      const u=j/m,swell=pow(sin(PI*u),.93)
      const sweep=crop?-29.25*top*u:3.8*sin(a*2.7)*u
      const shift=dx*swell+2.16*sin(8*u+seed*2)*swell+sweep
      for(let k=0;k<=n;k++){
        const across=k/n*2-1
        const off=across*width*(.04+.96*swell)
        growAt(start+u*len,shift+off,q)
        const h=height*swell*(1-across*across)-.27
        const t=q.tone*(.879+.18*(1-across*across))*shade
        buf.vertex(q.x+q.nx*h,q.y+q.ny*h,q.z+q.nz*h,seed+off/40,u*len/103,t)
      }
      if(j)buf.connect(buf.size-2*(n+1),n+1)
    }
  }
}

function fineStrands(field,crop,buf,rand){
  const q={},p=new T.Vector3(),last=p.clone(),n=p.clone(),w=p.clone()
  const count=713
  for(let i=0;i<count;i++){
    const a=TAU*((i+rand())/count-.5)
    if(crop&&abs(a)>1.29)continue
    const fly=rand()>.946
    const width=(.055+.129*rand())*(fly ? .61 : 1)
    const start=fly?rand()*19:-rand()*4.4
    const len=fly?31+43*rand():7.3+11*rand()
    const shift=(rand()-.5)*(fly?14:6.5)
    const shade=1.31+1.27*rand()
    const growAt=grow(field,crop,a)
    const turns=fly?12:6
    const phase=rand()*TAU
    const h=fly?1.74+4.37*rand():.41+.57*rand()
    for(let j=-1;j<=turns;j++){
      const u=j/turns
      const distance=start+u*len
      const wave=shift*u+.79*sin(PI*u)*sin(u*4.7+phase)
      growAt(distance,wave,q)
      const lift=max(.36-q.lift,0)+h*sin(PI*u)-.22
      n.set(q.nx,q.ny,q.nz)
      p.set(q.x,q.y,q.z).addScaledVector(n,lift)
      if(j>=0){
        const radius=width*(.074+.926*sin(PI*pow(u,.8)))
        w.subVectors(p,last).cross(n).normalize().multiplyScalar(radius)
        // Tangent cross outward normal, so the ribbon faces away from the skull.
        for(const side of [-1,1]){
          buf.vertex(p.x+w.x*side,p.y+w.y*side,p.z+w.z*side,a+.001*side,u,shade*(.66+.34*u))
        }
        if(j)buf.connect(buf.size-4,2)
      }
      last.copy(p)
    }
  }
}

// Very fine locks break up the silhouette in front of the ears.
function temple(field,side,buf,rand){
  const q={}
  for(let i=0;i<18;i++){
    const cluster=i<11?0:1
    const x=1.122+cluster*.069+rand()*.074
    const amount=rand(),shift=rand()*2.2-1.1
    const w=(i===0||i===11 ? .62 : .107+.193*amount)
    const h=.347+rand()*.279-.105*cluster
    const c=1.04+rand()*.8
    for(let j=0;j<=22;j++){
      const t=j/22
      const a=(x+.086*sin(PI*t*1.81)+.051*t)*side
      const b=.257-h*t
      field.sample(a,b,q)
      const rise=-.51+max(0,.46-q.lift)+sin(PI*t)*(4.5+shift)+3.96*t*t
      const taper=w*(1-.96*t*t)
      for(const k of [-1,1]){
        const off=taper*k*side
        buf.vertex(q.x+q.nx*rise+off*cos(a),q.y+q.ny*rise,q.z+q.nz*rise-off*sin(a),amount+.0017*k,t,c)
      }
      if(j)buf.connect(buf.size-4,2,side>0)
    }
  }
}
// At the crown the comb direction turns around the scalp. Construct that
// section on radial rings so the UV seam ends under a lock, away from the
// sparse latitude grid at the top of the head.
function whorl(field,buf){
  const {axis,front}=field
  const n=114,m=29,q={}
  for(let j=0;j<=m;j++){
    const v=j/m
    const rho=.0008+.653*v
    const sweep=1.07*pow(1-v,2.16)
    for(let i=0;i<=n;i++){
      const u=TAU*(i/n-.5)
      const a=u+sweep+.051*sin(4*u+.36)*sin(PI*v)
      const x=sin(rho)*sin(a)
      const y=sin(rho)*cos(a)
      const z=cos(rho)
      const azimuth=Math.atan2(x,front.z*y+axis.z*z)
      const lat=Math.asin(front.y*y+axis.y*z)
      field.sample(azimuth,lat,q)
      const f=q.flow-Math.round((q.flow-a)/TAU)*TAU
      const w=lerp(u,f,smooth(.018,.471,rho))
      const wave=.736*sin(11*w+6.*rho)+.438*cos(16*w+.7)+.256*sin(25*w-rho*6.)
      const t=bell((rho-.086)/.343)
      const lift=4.37*t-.77+1.19*wave*t*smooth(.006,.133,rho)
      const tone=q.tone*(.73+.27*smooth(0,.123,rho)+wave*.213*t)
      buf.vertex(q.x+lift*q.nx,q.y+lift*q.ny,q.z+lift*q.nz,12*w/TAU,rho*1.12,tone)
    }
    if(j)buf.connect(buf.size-2*(n+1),n+1,true)
  }
}

export function groom(field,crop){
  const rand=random(crop?46547:192384)
  const broad=new Surface(),edge=new Surface()
  locks(field,crop,broad,rand)
  if(crop)whorl(field,broad)
  fineStrands(field,crop,edge,rand)
  if(!crop)for(const side of [-1,1])temple(field,side,edge,rand)
  return {locks:broad,edge}
}

export function chignon(field){
  const buf=new Surface()
  const {pole,axis,front}=field
  const right=new T.Vector3(1,0,0),p=right.clone()
  function vertex(x,y,z,u,v,t){
    p.copy(pole).addScaledVector(right,x).addScaledVector(front,y).addScaledVector(axis,z)
    buf.vertex(p.x,p.y,p.z,u,v,t)
  }
  function tube(n,m,point,flip=false){
    for(let j=0;j<=m;j++){
      for(let i=0;i<=n;i++)point(i/n,j/m)
      if(j)buf.connect(buf.size-2*(n+1),n+1,flip)
    }
  }
  // A short base gathers the pulled-back hair. The pinned section then
  // turns around itself, sweeping over the top and folding into its centre.
  tube(62,12,(u,v)=>{
    const a=TAU*u
    const r=17.41+4.1*sin(PI*v)+.78*sin(a*6+v)
    vertex(r*cos(a),r*sin(a),-10+v*23,u*2+.25*v,v,.74+.14*sin(5*a))
  },true)
  function roll(u,v,lift){
    const phase=u*TAU
    const angle=phase+3.62*v-.15*cos(4.31*v+phase)
    const h=(PI-.002)*(v-.5),turn=cos(h)
    const wave=(2.04*sin(5*phase-.62*v)+1.24*cos(9*phase+1.89*v)+.64*sin(16*phase+v))*smooth(.01,.52,turn)
    const volume=turn*(36.4+wave+lift)
    const off=5.12*turn*cos(phase+v*3.62+.57)
    const z=19.4+sin(h)*(25.6+wave*.72+lift)+off-6.1*smooth(.806,.99,v)
    return [volume*cos(angle)+.94*turn,volume*sin(angle),z]
  }
  tube(120,42,(u,v)=>{
    const a=TAU*u
    const [x,y,z]=roll(u,v,0)
    const light=.84+.93*pow(sin(PI*v),.79)+.32*sin(5*a-.62*v)+.14*sin(9*a)
    vertex(x,y,z,u*5+.016*sin(TAU*u*7+v*2),v*1.55,light)
  },true)
  for(let i=0;i<7;i++){
    const seed=(i+.125)/7
    tube(6,36,(u,v)=>{
      const t=sin(PI*v)
      const x=(u-.5)*2
      const q=seed+.056*x+.038*sin(seed*TAU+v*6)
      const lift=-.73+pow(t,.67)*(1-x*x)*(2.39+1.23*sin(2*i))
      const [a,b,c]=roll(q,.078+.87*v,lift)
      vertex(a,b,c,.46*u,v*1.49,1.41+.36*t+.17*cos(i))
    },true)
  }
  return buf
}
