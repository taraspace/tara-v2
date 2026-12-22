import {Vector3} from 'three'
import {grid,smooth,bell,mix} from '../sand-finish.js'
import {cargoWaist,poseSide} from './cargo-waist.js'
import {leather,nickel,wire,spaced,liftFront} from './hipChain-hardware.js'

export {finish} from './hipChain-hardware.js'

export const regions={
  whole:{...leather,name:'Waist belt',fit:{height:50,offset:3}},
  tails:{...leather,material:{...leather.material,roughness:.62},color:'#0a090a',name:'Hanging straps',fit:{length:100}},
  eyelets:{...nickel,name:'Eyelets'},
  buckle:{...nickel,name:'Buckle and clips'}
}

const {sin,cos,PI,abs,max}=Math
const normal=new Vector3(0,0,1)

// Join a rolled ferrule to an actual hole in the strap. The outer ring
// compresses the leather. Each eyelet has a slightly dished, uneven rim.
function punched(b,name,surface,x,y,width,height,r,t,n,bias=0){
  let previous
  const lip=r*.68,phase=.63*x+.91*y
  for(const [radius,z,shade,metal] of [
    [0,-t,.24],[.97,-t,.57],[.97,-t,.97,1],[.76,-.94*t,1,1],[.93,-.58*t,1,1],[.97,-.14*lip,.86,1],
    [1,.12*lip,.44,1],[1.09,.24*lip,.11,1],[1.29,.33*lip,.025,1],
    [1.46,.24*lip,.15,1],[1.56,.09*lip,.32,1],[1.56,-.11*lip,.63,1],
    [1.4,-.1*lip,.69],[1.63,-.04*lip,.21],[1.97,.01*lip,0],[0,0,0]
  ]){
    const row=[],region=metal?'eyelets':name
    for(let i=0;i<n;i++){
      const a=2*PI*i/n,k=1/max(abs(cos(a)),abs(sin(a)))
      const wear=radius ? .013*sin(3*a+phase)+.008*cos(5*a-2*phase):0
      const u=x+(radius?bias:0)+cos(a)*(radius?(radius+wear)*r:width*k/2)
      const v=y+sin(a)*(radius?(radius+wear)*r:height*k/2)
      const p=surface(u,v,z+wear*r)
      const id=b.vertex(region,p,u*.001,v*.001)
      b.occlusion[id]=metal&&name==='tails'?shade*(.58+.42*shade):shade
      row.push(id)
    }
    if(previous?.region===region)for(let i=0;i<n;i++){
      const k=(i+1)%n
      b.quad(previous.row[i],previous.row[k],row[k],row[i])
    }
    previous={row,region}
  }
}

// A scored gutter catches a thin line of shadow inside the rolled edge.
function edge(b,name,t,n,path){
  const profile=[[-.25,-.04,0],[.46,.1,0],[.77,-.23,.46],[1.08,.03,.08],
    [1.56,.13,0],[1.94,-.21,.04],[2.03,-.72,.15],[1.91,-t+.48,.29],[1.48,-t,.42],[-.25,-t,.36]]
  const rim=grid(b,name,n,profile.length-1,(u,v,i,j)=>path(u,...profile[j]))
  for(const [j,row] of rim.entries())for(const {id} of row)b.occlusion[id]=profile[j][2]
}

// Each free end comes to rest against the projecting folds of the thigh.
// A strap spans local hollows and eases away from the denim just above the knee.
function tail(b,waist,sign,shift,lift,length){
  const {mm}=waist,angle=sign*.48,long=sign>0
  const hinge=waist(angle,23+shift,18+lift)
  const rows=long?16:8,step=(long?23.45:20.65)*length
  const half=long?12.88:11.88
  const end=step*rows+9,tip=end+(long?42:11)*length
  const swing=y=>{
    const t=y/tip
    return sign*((long?5:-6)*smooth(t*2.6)-3.1*smooth((t-.61)*2.5)+2.15*sin(5*t))
  }
  const turn=y=>sign*(.51-.22*smooth(y/86)+.10*sin(6*y/tip)+.22*smooth(y/335))
  // Sample both edges and interpolate between fold crests to preserve
  // tension as the hanging end passes over the denim wrinkles.
  const depths=[]
  for(let i=0;i<=32;i++){
    const y=tip*i/32,a=turn(y)
    let depth=-Infinity
    for(const x of [-half,0,half]){
      const xx=hinge.x+mm*(swing(y)+x*cos(a))
      depth=max(depth,waist.front(xx,hinge.y-y*mm)/mm+x*sin(a))
    }
    depths.push(depth+5.4)
  }
  const samples=depths.map((_,i)=>{
    const y=tip*i/32
    let z=-Infinity
    for(const [j,d] of depths.entries())z=max(z,d-((j-i)*tip/32)**2*.0013)
    return mix(hinge.z/mm,z,smooth(y/42))+(long?8:4.5)*smooth((y/tip-.67)*3.1)+lift*smooth(y/64)
  })
  function face(x,y,z){
    const t=max(0,Math.min(32,y/tip*32)),i=Math.min(31,Math.floor(t)),a=turn(y)
    const depth=mix(samples[i],samples[i+1],t-i)
    const bow=z-.49*(x/half)**2+.36*sin(.044*y)
    return new Vector3(hinge.x+mm*(swing(y)+x*cos(a)+bow*sin(a)),
      hinge.y-mm*y,mm*(depth+bow*cos(a)-x*sin(a)))
  }
  for(let i=0;i<rows;i++)for(const k of [-1,1])
    punched(b,'tails',face,k*half/2,9+step*(i+.5),half,step,2.57,2.8,16,k*.77)
  const taper=v=>half*(1-(long ? .94:.17)*max(0,long?v*2.7-1.7:v*3-2))
  for(const z of [0,-2.8]){
    grid(b,'tails',6,3,(u,v)=>face((u*2-1)*half,9*v,z),z===0)
    grid(b,'tails',6,9,(u,v)=>face((u*2-1)*taper(v),end+v*(tip-end),z),z===0)
  }
  for(const k of [-1,1])edge(b,'tails',2.8,rows*5+9,(u,w,z)=>{
    const j=u*(rows*5+9)-rows*5,v=max(0,j/9)
    const y=j<=0?(1+j/(rows*5))*end:mix(end,tip,v)
    return face(k*(taper(v)+w*(1-smooth((v-.64)/.36))),y,z)
  })
  edge(b,'tails',2.8,6,(u,w,z)=>face((2*u-1)*taper(1),tip+w*(long ? .3 : 1),z))
  // A folded leather tab passes over the lower bar of each D-ring.
  const path=[]
  for(let i=0;i<=18;i++){
    const a=PI*i/18
    path.push(face(9.3*cos(a),3-15*sin(a),-3.5))
  }
  wire(b,'buckle',path,normal,1.57*mm,10)
  grid(b,'tails',12,10,(u,v)=>face(16.8*(u-.5),4-5.3*sin(v*PI),-2.7+4*cos(v*PI)))
  // Roll the short keeper around the top of the ring and secure to the
  // belt with a domed rivet. Keep it clear of the neighbouring denim loop.
  const tab=[[-1.32,.41],[-.98,0],[-.5,-.33],[-.19,.26],[.28,.11],[.69,.52],[.85,1.16],[.9,2.16]]
  for(const k of [-1,1])grid(b,'whole',18,tab.length,(v,u,i,j)=>{
    const [w,z]=j?tab[j-1]:[-5.8,0]
    const t=PI*v
    return face(sign*4.8+k*(w+5.8),-19+(14-z)*sin(t),-3.78-(5.78-z)*cos(t))
  },k<0)
  // Turn the rear flap down against the belt, leaving a raised bead
  // along either side of the folded keeper.
  grid(b,'whole',8,6,(u,v)=>{
    const x=sign*4.8+8.5*(u-.5)
    const anchor=waist(angle+x/160,shift-2,5.2+lift)
    return face(x,-19,-9.56).lerp(anchor,v)
  })
  for(const k of [-1,1]){
    const bead=[]
    for(let i=0;i<=15;i++){
      const a=PI*(.48+.52*i/15)
      bead.push(face(sign*4.8+5.3*k,-19+13.9*sin(a),-3.78-5.7*cos(a)))
    }
    wire(b,'whole',bead,new Vector3(1,0,0),.48*mm,6,false)
  }
  grid(b,'buckle',16,6,(u,v)=>{
    const r=3.06*cos(1.56*v)
    return face(4.8*sign+r*cos(2*PI*u),-14+r*sin(2*PI*u),2.07+1.54*sin(v*PI*.5))
  })
}

export function cut(b,body,frame,item){
  const waist=cargoWaist(b,body,frame),{mm}=waist
  const fit=item.regions.whole.fit
  const shift=(50-fit.height)*.38,lift=fit.offset-3
  const arc=spaced(u=>waist(u*PI*2,shift,6))
  const length=arc.length/mm,step=(length-19)/29
  const face=(u,v,z)=>{
    const f=(u/length%1+1)%1,s=(f>.5?f-1:f)*length
    const crown=4.4*smooth((46-abs(s))/29)
    const angle=PI*2*arc.at(f)
    // Keep the belt flush through the side and rear keepers, with a
    // little more room at the fly. Pull the lower edge into the hip.
    const snug=smooth((abs(s)-86)/67)
    const curl=(1-.58*snug)*(.22*sin(22*PI*f+.19*v)+.29*cos(.21*v))
    const sweep=(1.6*bell(s/52)-.61*bell((abs(s)-112)/28))*smooth((v+6)/19)
    return waist(angle,v+shift+sweep,6.4-.75*snug+lift+crown+curl+z)
  }
  // The tongue laps over the right bar and the prong turns down
  // underneath its end. The buckle is pulled diagonally by the straps.
  for(let i=0;i<29;i++)punched(b,'whole',face,(i+.5)*step,0,step,31.2,4.4,3.4,24)
  for(const z of [0,-3.4])grid(b,'whole',9,8,(u,v)=>face(-19+19*u,(v-.5)*31.2,z),z===0)
  for(const k of [-1,1])edge(b,'whole',3.4,240,(u,w,z)=>face(u*length,k*(15.6+w),z))
  const rim=[]
  for(let j=0;j<4;j++)for(let i=0;i<=6;i++){
    const a=(j+i/6)*PI/2
    const x=(j===0||j===3?17:-10)+5*cos(a),y=(j<2?15:-15)+5*sin(a)
    rim.push(face(x+.108*y,y-.108*(x-4),2.7-.059*x))
  }
  wire(b,'buckle',rim,normal,2.14*mm,12)
  wire(b,'buckle',[face(-17,2,4),face(-14,1.92,5.7),face(-8,1.2,5.3),face(-5,1,4.6),face(-1,.5,.35)],
    new Vector3(0,1,0),1.62*mm,10,false)
  const lap=(x,y,z)=>{
    const bend=2.7+3.62*bell((x-22)/10)
    return face(x-10*smooth((6-x)/6),y*(1-.08*smooth((8-x)/6)),bend+z)
  }
  punched(b,'whole',lap,step*.5,0,step-1,28.8,4.4,2.4,24)
  for(const k of [-1,1])edge(b,'whole',2.4,24,(u,w,z)=>lap(.5+(step-1)*u,k*(14.4+w),z))
  edge(b,'whole',2.4,24,(u,w,z)=>lap(.5-w,(u-.5)*28.8,z))
  const keeper=[[26,1.7],[26.5,5.3],[27,6.2],[28.2,6.8],[29,6.5],[29.6,7],[34.4,7.1],
    [35,6.65],[35.9,6.9],[36.8,6.3],[37.4,5.6],[37.8,1.4]]
  grid(b,'whole',keeper.length-1,18,(u,v,i)=>{
    const [x,z]=keeper[i]
    return face(x+.06*(v-.5)*36,(v-.5)*36,z*(1-.97*(2*v-1)**8))
  })
  for(const sign of [-1,1])tail(b,waist,sign,shift,lift,.7+.003*item.regions.tails.fit.length)
}

// Blend the lower strap through the same knee arc as the cargo leg.
// The upper end keeps its waist binding as the knee swings forward.
export function pose(cut,ref,frame,body,positions){
  liftFront(cut,ref,frame,body,positions,3.3,2.5,32)
  const start=cut.regions.indexOf('tails')*3
  let split=start
  while(split<positions.length&&cut.positions[split]<0)split+=3
  poseSide(cut,ref,frame,body,positions,'r',start,split)
  poseSide(cut,ref,frame,body,positions,'l',split,positions.length)
}
