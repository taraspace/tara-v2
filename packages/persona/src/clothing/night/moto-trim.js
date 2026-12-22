import {Vector3} from 'three'
import {grid,bell,mix,smooth,tape} from '../sand-finish.js'

const {PI,sin,cos,min,max}=Math
const up=new Vector3(0,1,0)
const mm=.001
const shift=(v,h)=>({p:v.p.clone().addScaledVector(v.normal,h*mm),normal:v.normal})
const between=(a,b,t)=>({p:a.p.clone().lerp(b.p,t),normal:a.normal.clone().lerp(b.normal,t).normalize()})
function along(line,u){
  const k=max(0,min(1,u))*(line.length-1),i=min(line.length-2,Math.floor(k))
  return between(line[i],line[i+1],k-i)
}
function surface(panel){
  return (u,v,h=0)=>{
    const k=max(0,min(1,v))*(panel.length-1),i=min(panel.length-2,Math.floor(k))
    return shift(between(along(panel[i],u),along(panel[i+1],u),k-i),h)
  }
}
const path=(n,fn)=>Array.from({length:n+1},(_,i)=>fn(i/n))
const tangent=(line,i)=> (line[i+1]??line[i]).p.clone().sub((line[i-1]??line[i]).p).normalize()
const edge=(panel,i)=>panel.map(row=>row.at(i))
function patch(b,name,n,m,fn,flip){
  const normals=[]
  const panel=grid(b,name,n,m,(u,v,i,j)=>{
    const k=fn(u,v)
    normals.push(k.normal)
    return k.p
  },flip)
  for(const [j,row] of panel.entries())for(const [i,k] of row.entries())k.normal=normals[j*(n+1)+i]
  return panel
}

// Rolled cross sections, in mm along the tangent plane and surface normal.
function strip(b,name,line,profile,side=1){
  const axis=line.map((k,i)=>k.normal.clone().cross(tangent(line,i)).multiplyScalar(mm*side))
  const rows=grid(b,name,line.length-1,profile.length-1,(_,v,i,j)=>{
    const [x,y]=profile[j],k=line[i]
    return k.p.clone().addScaledVector(axis[i],x).addScaledVector(k.normal,mm*y)
  },side<0)
  for(const [j,row] of rows.entries())for(const k of row)b.occlusion[k.id]=profile[j][2]||0
}
function rim(b,line,side,name='welts'){
  strip(b,name,line,[[4,-2.1,.72],[-.1,-2.3,.6],[-1.5,-1.36,.28],[-1.65,.1],[-1,1.23],[.15,1.6],
    [1.4,1.41],[2,1,.23],[2.62,1.31],[4,.92],[4.75,-.58,.4]],side)
}
function stitch(b,line,lift=.5){
  strip(b,'thread',line,[[-.58,lift-.51,.49],[-.32,lift],[0,lift+.18],[.31,lift],[.58,lift-.51,.49]])
}
function welt(b,line,width,lift){
  const w=width*.5
  strip(b,'welts',line,[[-w,-.7,.7],[-w,lift-1,.26],[1-w,lift],[2-w,lift+.17],[3-w,lift-.26,.25],
    [4-w,lift],[w-4,lift],[w-3,lift-.26,.25],[w-2,lift+.17],[w-1,lift],[w,lift-1,.26],[w,-.7,.7]])
}

// A lathed cap or an open grommet with a separate dark bore.
function stud(b,k,r=6.3,hole=false){
  const {p,normal}=k
  const a=normal.clone().cross(Math.abs(normal.y)>.83?new Vector3(0,0,1):up).normalize()
  const c=normal.clone().cross(a)
  const profile=hole?[[1,-.4],[1,.12],[.84,.29],[.66,.24],[.54,.08],[.54,-.5]]:
    [[1,-.22],[1,.14],[.92,.29],[.78,.29],[.72,.21],[.66,.33],[.47,.4],[.01,.45]]
  grid(b,'hardware',24,profile.length-1,(u,v,i,j)=>{
    const [q,z]=profile[j],t=u*2*PI
    return p.clone().addScaledVector(a,mm*r*q*cos(t)).addScaledVector(c,mm*r*q*sin(t)).addScaledVector(normal,mm*r*z)
  })
}

// A closed rectangular wire loop with rounded corners. Also used for the
// tiny window through the end of a slider pull.
function loop(b,origin,x,y,width,height,r,wire){
  const z=x.clone().cross(y).normalize()
  const points=[]
  for(let j=0;j<4;j++)for(let i=0;i<=4;i++){
    const t=(j+i/4)*PI/2
    points.push([width*.5*(j===0||j===3?1:-1)+r*cos(t),height*.5*(j<2?1:-1)+r*sin(t),t])
  }
  points.push(points[0])
  grid(b,'hardware',points.length-1,8,(u,v,i)=>{
    const [a,d,t]=points[i],w=wire*cos(v*2*PI)
    return origin.clone().addScaledVector(x,mm*(a+w*cos(t))).addScaledVector(y,mm*(d+w*sin(t)))
      .addScaledVector(z,mm*wire*sin(v*2*PI))
  })
}

function slider(b,k,down){
  const y=down.clone().projectOnPlane(k.normal).normalize(),x=y.clone().cross(k.normal).normalize()
  const point=(a,d,h)=>k.p.clone().addScaledVector(x,a*mm).addScaledVector(y,d*mm).addScaledVector(k.normal,h*mm)
  const plates=[[-5,3.3,1.5],[0,4.5,3],[5,2.9,1.8],[6,2.6,1.5],[15,3.1,1.2]]
  grid(b,'hardware',10,plates.length-1,(u,v,i,j)=>{
    const [d,r,h]=plates[j]
    return point(r*cos(2*PI*u),d,4+h*sin(2*PI*u)+d*.17)
  },true)
  loop(b,point(0,17,7),x,y,3.5,4.5,.94,1.06)
  loop(b,point(0,3,7),x,y,2.3,5.4,1.16,.94)
}

// Each pitch is fixed in the pattern, even on a different size wearer.
// The teeth have beveled crowns separated by real gaps in the tape.
function zip(b,line,count,width,pull){
  welt(b,line,width+10,1.95)
  const w=width*.5
  strip(b,'welts',line,[[-w-1,2.1,.68],[w+1,2.1,.68]])
  const tooth=[[-1,-.6],[-1,.37],[-.75,.88],[.38,.96],[1,.55],[1,-.61]]
  for(let j=0;j<count;j++){
    const k=along(line,(j+.5)/count)
    const a=along(line,j/count),c=along(line,(j+1)/count)
    const y=c.p.clone().sub(a.p),x=k.normal.clone().cross(y).normalize()
    grid(b,'hardware',5,3,(u,v,i,l)=>{
      const [side,h]=tooth[i],t=[-.41,-.31,.28,.4][l]
      return k.p.clone().addScaledVector(x,mm*w*side)
        .addScaledVector(k.normal,mm*(2.51+h-(l===0||l===3?.54:0)))
        .addScaledVector(y,t+side*.08)
    },true)
  }
  if(pull)slider(b,shift(line.at(-1),2.4),pull)
}

export function finishSleeve(b,sleeve,front,side){
  const at=surface(sleeve)
  rim(b,sleeve.at(-1),-side)
  stitch(b,sleeve.at(-2))
  tape(b,'welts',sleeve[0],7,side,false,.55)
  stitch(b,sleeve[1])
  if(front){
    const seam=path(112,t=>at(.232+.036*t,t))
    tape(b,'welts',seam,4,side,false,.24)
    stitch(b,seam,1.13)
    zip(b,path(28,t=>at(.902+.021*t,.76+.232*t)),33,4,new Vector3(-side,.08,.12))
  }
}

function band(b,shell,side){
  const at=surface(shell)
  const panel=patch(b,'belt',shell[0].length-1,10,(u,v)=>at(u,.013+.084*v,2.8+1.7*sin(v*PI)),side<0)
  rim(b,shell[0],side)
  rim(b,panel.at(-1),-side,'belt')
  rim(b,panel[0],side,'belt')
  stitch(b,panel[1])
  stitch(b,panel[9])
  return panel
}

export function finishBack(b,shell,sign,neck){
  band(b,shell,-sign)
  const at=surface(shell)
  tape(b,'welts',edge(shell,-1),6,sign,false,.75)
  for(const line of [path(64,u=>at(u,.803-.046*cos(u*PI))),
    path(72,v=>at(.54+.09*v+.014*sin(v*PI),.105+.69*v))]){
    tape(b,'welts',line,7,sign,false,.54)
    stitch(b,line,1.42)
  }
  const rise=patch(b,'lapels',neck,12,(u,v)=>{
    const k=at(u*neck/(shell[0].length-1),1)
    k.p.y+=.019*v
    k.p.z-=.009*v
    k.p.x+=sign*.022*u*v
    return k
  },sign>0)
  rim(b,rise.at(-1),sign,'lapels')
  return edge(rise,-1)
}

function beltEnd(b,at,sign,scale){
  const left=sign<0,base=at(.288,.094,5),bottom=at(.29,.011,7)
  const tab=patch(b,'belt',12,42,(u,v)=>{
    const k=between(base,bottom,smooth(v*3))
    const width=17.8-(left?12*smooth((v-.895)/.105):0)
    const x=(2*u-1)*width,fall=left?186:117
    k.p.y=base.p.y-scale*(v*fall-x*.21)
    k.p.x+=sign*scale*(x+v*(left?52:31)-3*sin(6*v))
    k.p.z+=scale*(9*sin(v*PI)-v*16-x*(.5-.38*v)+4*sin(u*PI))
    return k
  },sign>0)
  for(const j of [0,-1]){
    rim(b,edge(tab,j),j? -sign:sign,'belt')
    stitch(b,edge(tab,j?-2:1))
  }
  rim(b,tab.at(-1),-sign,'belt')
  const locate=surface(tab)
  if(left){
    for(const v of [.25,.384,.518,.652])stud(b,locate(.5,v,1),4.35,true)
  }else{
    const k=locate(.5,1)
    const x=tangent(tab.at(-1),6),y=k.normal.clone().cross(x).normalize()
    loop(b,k.p.clone().addScaledVector(y,-.011),x,y,35,20,2.7,1.85)
    loop(b,k.p.clone().addScaledVector(y,-.012),x,y,.4,18,1,1)
    welt(b,tab[39],11,3)
  }
  const keeper=path(14,t=>at(.516,.106-.102*t,5+3*sin(PI*t)))
  welt(b,keeper,14,2)
  stitch(b,keeper,2.4)
}

export function finishFront(b,shell,sign,scale){
  const at=surface(shell),left=sign<0
  band(b,shell,sign)
  beltEnd(b,at,sign,scale)
  rim(b,edge(shell,0),-sign)
  // Fold out the inner facing. It is broadest just above the bust,
  // where its upper edge cuts back toward the notch below the collar.
  const lapel=patch(b,'lapels',26,46,(u,v)=>{
    const height=.456+.471*v
    const outer=mix(.435,.055,max(0,(v-.578)/.422))
    const reach=.007+outer*(v<.578?(v/.578)**1.42:1)
    const k=at(reach*u,height+.018*u*v,2.6+5*sin(PI*v)+6*sin(u*PI)*sin(v*PI))
    k.p.x-=sign*scale*5*bell(u/.14)*sin(v*PI)
    return k
  },sign<0)
  const lap=surface(lapel)
  rim(b,edge(lapel,0),-sign,'lapels')
  rim(b,edge(lapel,-1),sign,'lapels')
  stitch(b,edge(lapel,-2))
  stud(b,lap(.83,.584,1))
  // One zipper climbs the free edge and continues around the roll.
  // Its opposite half is inset into the rider's left front panel.
  if(left){
    const zipLine=path(118,t=>t<.602?at(0,.454*t/.602,1.55):lap(1,.578*(t-.602)/.398,1.6))
    zip(b,zipLine,127,4.7)
    zip(b,path(32,t=>at(.286+.248*t,.527+.133*t)),37,5,new Vector3(.43,-1,.08))
    const flap=patch(b,'welts',20,10,(u,v)=>at(.107+u*.341,.176+.068*v-.01*u-.014*bell((u-.5)/.29)*(1-v),3+2*sin(u*PI)),true)
    rim(b,flap[0],sign)
    rim(b,flap.at(-1),-sign)
    for(const i of [0,-1])rim(b,edge(flap,i),i?sign:-sign)
    stitch(b,flap[1])
    stud(b,surface(flap)(.5,.33,1.6),5.5)
  }else{
    zip(b,path(108,t=>at(.381-.209*t+.026*sin(5*t),.692-.685*t,2+4*smooth((t-.84)/.05))),
      125,4.7,new Vector3(.19,-1,.18))
  }
  zip(b,path(44,t=>at(.788-.258*t,.129+.259*t)),43,5.6,new Vector3(sign*.33,-1,.06))
}

export function finishShoulder(b,front,back,sign,stand){
  const at=surface(front),rear=surface(back)
  const collar=patch(b,'lapels',28,22,(u,v)=>{
    const reach=.56*(1-v)+.13*v
    const k=at(reach*u,.838+.162*v-.018*u*(1-v),3+6*(1-v)+4*sin(PI*u))
    // Turn the short end onto the actual neck stand, with one sewn edge.
    const seam=along(stand,u)
    const roll=smooth((v-.38)/.62)
    k.p.y+=.016*u*v+.005*sin(PI*v)
    k.p.z+=.005*(1-v)
    k.p.x+=sign*.009*u*v
    k.p.lerp(seam.p,roll*v)
    k.normal.lerp(seam.normal,roll*v).normalize()
    return k
  },sign<0)
  // Fold the inner edge back to the neckline. The stand and both
  // fronts stay closed when viewed edge-on and when the shoulders drop.
  const fold=edge(collar,0)
  patch(b,'lapels',6,22,(u,v)=>between(at(0,.838+.162*v),along(fold,v),u),sign<0)
  rim(b,collar[0],sign,'lapels')
  rim(b,edge(collar,-1),sign,'lapels')
  rim(b,edge(collar,0),-sign,'lapels')
  stitch(b,collar[1])
  stud(b,surface(collar)(.79,.155,2))
  const epaulet=patch(b,'belt',28,12,(u,v)=>{
    const along=.17+.81*u
    const t=(v-.5)*(.101-.06*smooth(1-u*6))
    const k=t<0?at(along,1+t):rear(1-(1-along)*44/64,1-t)
    k.p.y+=.004+.004*sin(PI*v)+.002*sin(PI*u)
    return k
  },sign>0)
  rim(b,epaulet[0],-sign)
  rim(b,epaulet.at(-1),sign)
  rim(b,edge(epaulet,0),sign)
  stud(b,surface(epaulet)(.14,.49,1),5.7)
  for(const u of [.71,.78,.85])stitch(b,path(14,t=>at(u,.82+.17*t)))
}
