import * as T from 'three'
import {TAU,PI,min,max,abs,lerp,sin,cos,sqrt,sat,bell,smooth} from './surface.js'

const half=PI*.5
const O=new T.Vector3(0,10,10)
const lo=-1.15

// Project just the crown into a tiny spherical distance field. Keeping the
// first hit avoids inheriting the helix of the ears as a bump in the hair.
export function scalpRadius({anchor:p,triangles:f}){
  const w=184,h=100
  const r=new Float32Array(w*h)
  const s=new Float32Array(p.length)
  for(let i=0;i<p.length;i+=3){
    const dx=1000*p[i],dy=1000*p[i+1]-1610,dz=1000*p[i+2]-10
    if(dy< -125||abs(dx)>95)continue
    const radius=sqrt(dx*dx+dy*dy+dz*dz)
    s[i]=(Math.atan2(dx,dz)/TAU+.5)*w
    s[i+1]=(Math.asin(dy/radius)-lo)/(half-lo)*(h-1)
    s[i+2]=radius
  }
  for(let j=0;j<f.length;j+=3){
    const a=3*f[j],b=3*f[j+1],c=3*f[j+2]
    if(!s[a+2]||!s[b+2]||!s[c+2])continue
    const ax=s[a],ay=s[a+1]
    let bx=s[b]-ax,cx=s[c]-ax
    bx-=w*Math.round(bx/w)
    cx-=w*Math.round(cx/w)
    const by=s[b+1]-ay,cy=s[c+1]-ay
    const det=bx*cy-by*cx
    if(abs(det)<1e-9)continue
    const x0=Math.ceil(ax+min(0,bx,cx)),x1=Math.floor(ax+max(0,bx,cx))
    const y0=max(0,Math.ceil(ay+min(0,by,cy))),y1=min(h-1,Math.floor(ay+max(0,by,cy)))
    for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++){
      const u=((x-ax)*cy-(y-ay)*cx)/det
      const v=((y-ay)*bx-(x-ax)*by)/det
      if(u<0||v<0||u+v>1)continue
      const d=s[a+2]*(1-u-v)+s[b+2]*u+s[c+2]*v
      const k=y*w+(x+w)%w
      if(!r[k]||r[k]>d)r[k]=d
    }
  }
  // Complete the pole and smooth out the low-resolution back of the head.
  for(let i=0;i<w;i++)r[(h-1)*w+i]=109.9
  const temp=new Float32Array(r.length)
  for(let pass=0;pass<3;pass++){
    for(let j=0;j<h;j++)for(let i=0;i<w;i++){
      const k=j*w+i
      const a=r[k+(i+1===w?1-w:1)],b=r[k+(i===0?w-1:-1)]
      const c=r[k+(j? -w:0)],d=r[k+(j+1<h?w:0)]
      const count=+(a>0)+ +(b>0)+ +(c>0)+ +(d>0)
      const avg=(a+b+c+d)/(count||1)
      temp[k]=r[k]?lerp(r[k],avg,.39):avg
    }
    r.set(temp)
  }
  return (a,b)=>{
    const x=(a/TAU+.5)*w,y=sat((b-lo)/(half-lo))*(h-1)
    const i=Math.floor(x),j=min(h-2,Math.floor(y))
    const k=j*w+(w+i)%w,l=j*w+(w+i+1)%w
    return lerp(lerp(r[k],r[l],x-i),lerp(r[k+w],r[l+w],x-i),y-j)
  }
}

// Front widow's peak, temples, short sideburn, ear clearance and nape.
// The angle around the vertical axis is paired with elevation above the ears.
const knots=[
  [0,.485],[10,.512],[18,.508],[25,.487],[33,.445],[41,.343],
  [47,.298],[52,.258],[56,.194],[61,.165],[65,.104],[68,.044],
  [70,-.041],[72,-.156],[73,-.18],[74,-.168],[75,-.125],[77,.017],[81,.063],[89,.087],
  [96,.098],[101,.072],[104,.03],[107,-.163],[111,-.362],[118,-.531],
  [124,-.618],[135,-.735],[148,-.818],[163,-.883],[180,-.891]
]
export function hairline(a,crop){
  const u=abs(a)*180/PI
  let i=0
  while(i<knots.length-2&&knots[i+1][0]<u)i++
  const t=sat((u-knots[i][0])/(knots[i+1][0]-knots[i][0]))
  const base=lerp(knots[i][1],knots[i+1][1],t*.73+.27*t*t*(3-2*t))
  const asym=.009*sin(7*a)+.004*sin(17*a+.26)+.006*sin(12*a)+.003*sin(37*a)+.004*sin(53*a+.69)+.002*sin(76*a)
  return base+asym+.037*bell(u/29)+(crop ? .085*bell((u-31)/13.2)+.023*bell(u/18)-.068*bell((u-73)/2.48)+.047*smooth(110,160,u) : 0)
}

export function chart(radius,crop){
  const b=crop ? .82 : 1.03
  const axis=new T.Vector3(0,sin(b),-cos(b)),front=new T.Vector3(0,cos(b),sin(b))
  function sample(a,latitude,out){
    const c=cos(latitude),x=c*sin(a),y=sin(latitude),z=c*cos(a)
    const start=hairline(a,crop)
    const along=latitude-start
    const alpha=Math.atan2(x,y*front.y+z*front.z)
    const rho=Math.acos(max(-1,min(1,y*axis.y+z*axis.z)))
    const growth=smooth(-.035,.292,along)
    const brow=smooth(.18,.59,z)
    const seal=smooth(.14,.74,rho)
    const crown=smooth(.202,.963,y)
    const bias=crop?-.32:.062
    const sweep=(crop ? .34 : .069)*crown*brow
    const f=alpha+sweep+.074*sin(2.37*rho+1.87)*sin(2*alpha)+.021*sin(5*alpha+rho)
    const wave=f+seal*(.018*sin(f*6.0+rho*3.47)+.012*sin(f*9.0+rho*2.1))
    const part=bell((f-bias)/.041)*brow
    // Fade high angular frequencies before they alias on the short rings
    // near the comb axis. The crown locks supply relief there.
    const ridge=.72*sin(19*wave+.84)+seal*(.31*sin(34*wave+.73*rho)+.09*sin(54*wave))
    const torch=seal*(.375+.625*crown)
    let volume=crop?1.32+7.2*crown+7.4*brow*crown:5.84+4.07*crown+1.32*brow
    volume+=(crop?2.2:1.4)*ridge*torch-(crop?3.74:2.84)*part
    const head=radius(a,latitude)
    const r=head+lerp(crop ? .38 : -.52,volume,growth)+(crop ? .46 : .93)*bell((along-.074)/.074)
    out.lift=r-head
    out.x=O.x+x*r;out.y=O.y+y*r;out.z=O.z+z*r
    out.nx=x;out.ny=y;out.nz=z
    out.flow=wave
    out.rho=rho
    out.tone=(1.26+.53*growth+.33*ridge*torch+.16*seal*sin(52*wave))*(1-.4*part)
    out.tone*=.76+.24*smooth(-.8,0,y)
    out.tone*=.7+.3*seal
    out.fade=crop ? .82*(1-brow)*(1-smooth(.03,.44,y))*(1-smooth(-.041,.566,along)) : 0.
    return out
  }
  return {axis,front,origin:O,pole:O.clone().addScaledVector(axis,radius(PI,b)+9.1),sample}
}
