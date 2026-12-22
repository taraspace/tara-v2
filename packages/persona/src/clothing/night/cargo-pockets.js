import {Vector3} from 'three'
import {mix,smooth,bell} from '../sand-finish.js'
import {wire} from './hipChain-hardware.js'

const {PI,cos,sin,min,max}=Math

export function cargoPockets({b,P,section,button,welt,sign,mm,ease}){
  // Two bellows pockets. The front edge fans across the leg as each
  // pocket fills, while a centre pleat takes up the width under the flap.
  const flaps=[],pleats=[]
  for(const [top,length,phase] of [[426,192,sign],[645,164,2.2+sign]]){
    const low=top>600
    const patch=(x,y,lift=0)=>{
      const edge=min(x,1-x)
      const sway=.007*sin(4*y+phase)*sin(PI*y)
      const u=mix(.757-.045*y,1.151+.019*y,x)+sway
      const h=top+22+(length-22)*y+6*sin(PI*x)+5*sin(2*PI*x+phase)*y
      const line=x+.016*sin(y*5+phase)+.022*sin(y*PI)*sin(x*PI*2)
      const pleat=11*bell((line-.51)/.106)-24*bell((line-.419)/.036)-25*bell((line-.598)/.036)
      const tug=y+.29*sin(x*4+phase)
      const pinch=5*bell((tug-.69)/.10)-5*bell((tug-.81)/.073)
      // Tension radiating from the flap corners produces two unequal
      // diagonal folds that open toward the central inverted pleat.
      const draw=x<.5?y+1.32*x:y+1.16*(1-x)
      const diagonal=(12*bell((draw-.92)/.087)-13*bell((draw-1.02)/.071))
        *bell((x-.50)/.38)*smooth((y-.21)/.17)
      const ridge=5*bell((x-.157-.04*sin(y*5+phase))/.056)
      const fan=bell((x-.725)/.13)*(11*bell((y-.46+1.4*(x-.7))/.104)-16*bell((y-.43+1.24*(x-.7))/.103))
      const body=14+2.5*cos(7*x+4*y)+pleat+pinch+fan+diagonal+ridge+3*sin(17*x-6*y)-8*bell((edge-.13)/.048)
      const gather=smooth(edge/.09)*smooth((1-y)/.079)
      const expansion=smooth((y-.242)/.175)
      const spacing=12*smooth(y/.17)*smooth(edge/.225)
      return P(u,h,1.8+gather*mix(spacing,max(2,body),expansion)+lift)
    }
    pleats.push(patch)
    const pocket=section('pockets',38,26,(u,v)=>patch(u,v))
    for(const [j,row] of pocket.entries())for(const [i,v] of row.entries()){
      const x=i/38,y=j/26
      const line=x+.016*sin(y*5+phase)+.022*sin(y*PI)*sin(x*PI*2)
      const tug=y+(x<.5?1.32*x:1.16*(1-x))
      b.occlusion[v.id]=min(.96,.88*bell((y-.17)/.16)+.81*bell((line-.419)/.051)
        +.51*bell((tug-1.02)/.073)*bell((x-.50)/.38)
        +.88*bell((line-.598)/.046)+.57*bell((min(x,1-x)-.136)/.056))
      b.uv[2*v.id]=1+.167*x+(low ? .22 : 0)
      b.uv[2*v.id+1]=.001*(length-22)*y
    }
    for(const x of [.021,.979])welt(26,(v,q,l)=>patch(x+q*.006,v,l),4.6,.72)
    welt(38,(u,q,l)=>patch(u,.975+q*.006,l),4,.76)

    // The flap covers the top gather, with a folded underside and
    // compressed double stitching around rounded placket corners.
    const flap=(x,y,lift=0)=>{
      const u=.753+.405*x+(low ? .022 : 0)+.008*y*cos(4*x+phase)
      // The turned lower edge pulls up under each metal keeper.
      const keeper=bell((x-.19)/.088)+bell((x-.83)/.09)
      const h=top+(low?65:62)*y-5*x+2*sin(PI*x+phase)-(6*Math.pow(2*x-1,10)+2.6*keeper)*y
      const side=smooth(min(x,1-x)/.13)
      const press=2.2*sin(8*x+phase)+1.5*sin(19*x-2*y)-2.8*keeper
      const fold=2.7+(12+side*(12+press)+1.7*sin(5*y-4*x))*smooth(y/.64)-2*smooth((y-.74)/.26)
      return P(u,h,fold+lift)
    }
    flaps.push(flap)
    const flapFront=section('pockets',30,14,(u,v)=>flap(u,v))
    for(const [j,row] of flapFront.entries())for(const [i,v] of row.entries()){
      const x=i/30,y=j/14
      b.occlusion[v.id]=.23+.27*bell((y-.15)/.14)+.38*bell((x-.19)/.085)+.38*bell((x-.81)/.085)
      b.uv[2*v.id]=1.50+.157*x+(low ? .22 : 0)
      b.uv[2*v.id+1]=.062*y
    }
    section('pockets',30,3,(x,y)=>flap(x,1+.021*sin(PI*y),-3.4*y))
    section('pockets',30,5,(x,y)=>flap(x,1-y,-3.4))
    for(const x of [0,1])section('pockets',14,2,(u,v)=>flap(x,u,-3.4*v))
    for(const y of [.055,.904,.973])welt(30,(u,q,l)=>flap(u,y+q*.017,l),3,.51)
    for(const x of [.029,.971])welt(14,(u,q,l)=>flap(x+q*.005,u,l),3,.57)
    for(const x of low?[.08,.50,.91]:[.056,.16,.91])button(flap,x,.692,.00417,1.27)
    for(const edge of [low ? .195 : .303,.805]){
      const keeper=(x,y,l=0)=>flap(edge+.127*(x-.5),y,1.75+l+.94*sin(PI*x))
      section('straps',5,14,(x,y)=>keeper(x,y))
      for(const y of [.29,.78])button(keeper,.50,y,.0031,1.25)
    }
  }

  // Turned pocket opening above the knee and two narrow sewn darts.
  const slit=(x,q,l)=>P(.525+.442*x,247-8*x+q+3*sin(PI*x),l+1.2*sin(PI*x))
  const cut=section('pockets',30,7,(x,y)=>slit(x,-3+10*y,1.4+1.5*sin(y*PI)))
  for(const [j,row] of cut.entries())for(const v of row)b.occlusion[v.id]=.14+.83*bell((j-6)/2.2)
  welt(25,slit,6,3.2)
  for(const x of [.012,.98])button(slit,x,0,.0033,4.1)
  for(const x of [.545,.914]){
    const dart=(v,q,l)=>P(x+.049*v+.0034*q,245+140*v,l+3.03*(1-v))
    welt(24,dart,3,1.3)
    welt(24,(v,q,l)=>dart(v,q+6*(1-v),l),2.6,.7)
    button(dart,.016,2,.0026,2)
  }

  // Leather tails fold around the rings. Shape each strap between
  // attachment points, so that the tips stay free of the leg below.
  function ring(p,width,height,angle){
    const loop=[]
    for(let i=0;i<22;i++){
      const t=2*PI*i/22,w=width*mm*cos(t)
      loop.push(new Vector3(p.x-sign*w*sin(angle),p.y+height*mm*sin(t),p.z+w*cos(angle)))
    }
    wire(b,'hardware',loop,new Vector3(sign*cos(angle),0,sin(angle)),1.66*mm)
  }
  function hang(knots,width,angle,leather){
    const [start]=knots,end=knots[knots.length-1]
    const path=(x,v,l=0)=>{
      const y=mix(start.y,end.y,v)
      const i=v>=1?knots.length-1:knots.findIndex((p,i)=>i&&p.y<=y)
      const a=knots[i-1],d=knots[i]
      const t=(a.y-y)/(a.y-d.y)
      // Tangents follow the neighbouring supports. A hard bend at
      // every control point would make slack webbing look creased.
      const before=knots[max(0,i-2)],after=knots[min(i+1,knots.length-1)]
      const p=a.clone().lerp(d,smooth(t))
      const span=a.y-d.y
      p.addScaledVector(d.clone().sub(before),span*t*(1-t)**2/(before.y-d.y))
      p.addScaledVector(after.clone().sub(a),-span*t*t*(1-t)/(a.y-after.y))
      const turn=angle+.27*sin(PI*2*v+sign)+.08*sin(v*13+2)
      const dx=(x-.5)*width
      p.x+=sign*mm*(l*cos(turn)-dx*sin(turn)+1.4*sin(t*PI)**2)
      p.z+=mm*(l*sin(turn)+dx*cos(turn)+2*sin(8*v)*v)
      return p
    }
    const profile=[[0,-1.7],[0,0],[.5,.43],[1,0],[1,-1.7],[0,-1.7]]
    const kind=leather?'straps':'seams'
    section(kind,5,46,(x,v,i)=>path(profile[i][0],v,profile[i][1]))
    section(kind,4,1,(x,y)=>path(x,1,-1.7*y))
    section(kind,5,8,(x,v)=>path(x,.016-.016*cos(PI*v),.63+2.9*sin(PI*v)))
    if(!leather)for(const x of [.12,.88])welt(42,(v,q,l)=>path(x+q*.066,v,l),1.75,.22)
    return path
  }
  const tab=(x,v,l=0)=>P(.803+(x-.5)*.059,240+31*v,5+l+2.5*sin(PI*v))
  section('straps',5,9,(u,v)=>tab(u,v))
  section('straps',6,8,(x,v)=>tab(x,.921+.128*sin(v*PI),.97+3.1*cos(v*PI)))
  const anchor=tab(.5,1,1)
  anchor.y-=6*mm
  ring(anchor,10,9,.45)
  anchor.y-=8*mm
  const lead=hang([anchor,P(.832,357,8),P(.845,410,7),
    flaps[0](.295,.39,9+ease*.14),flaps[0](.295,.63,10+ease*.14),
    flaps[0](.296,.96,10+ease*.10),P(.90,549,35+ease*.11)],16,.34,true)
  for(let i=0;i<12;i++)button(lead,.5,.043+i*.084,.00336,1.14)

  for(const [index,x,z,stop] of [[0,.805,-.032,808+24*sign],[1,.195,.064,890+3*sign]]){
    const anchor=flaps[index](x,.982,index ? 6.4 : 4)
    anchor.y-=8*mm
    ring(anchor,9,10,0)
    anchor.y-=9*mm
    const exit=anchor.clone()
    exit.x+=sign*mm*(index?17:8+ease*.54)
    exit.y-=55*mm
    const tail=P(1,stop)
    // The front tape clears the bellows, then hangs in front of the
    // tapering calf. The shorter rear tape ends against the pocket.
    tail.x=exit.x+sign*mm*(index?-28:-5+ease*.15)
    tail.z=z
    const mid=exit.clone().lerp(tail,.51)
    mid.x+=sign*mm*(index?1:1+ease*.22)
    const drape=mid.clone().lerp(tail,.54)
    drape.x-=sign*mm*8
    const shoulder=anchor.clone().lerp(exit,.3)
    shoulder.x+=sign*mm*(index?8:ease*.14)
    const path=index?[anchor,shoulder,exit,mid,drape,tail]:[anchor,shoulder,exit,mid,tail]
    const web=hang(path,13,index ? .71 : -.69,false)
    button(web,.5,.048,.0027,1.3)
  }
  // The central return is caught in the base seam. The valleys to
  // either side open up independently under the hanging hardware.
  for(const [index,patch] of pleats.entries()){
    const fold=(x,y,l=0)=>{
      const w=.503-.009*sin(y*5+sign)+.109*(x-.5)
      const tuck=smooth(y/.122)*smooth((1-y)/.092)
      return patch(w,.246+.731*y,l+1.07+tuck*(3.51+1.2*sin(PI*x)))
    }
    const ridge=section('pockets',8,26,(u,v)=>fold(u,v))
    for(const [j,line] of ridge.entries())for(const [i,v] of line.entries()){
      b.uv[2*v.id]=1.077+(index ? .22 : 0)+.002*i
      b.uv[2*v.id+1]=.045+.0042*j
      b.occlusion[v.id]=min(.96,.16+.67*bell(j/4)+.72*bell((i-6)/1.1))
    }
    for(const x of [.08,.94]){
      section('pockets',26,3,(v,u)=>fold(x,v,-u*4.43))
      welt(26,(v,q,l)=>fold(x+.065*q,v,l),2.34,.17)
    }
    if(index)button(flaps[index],.50,.35,.00417,1.27)
  }
  // Leather keepers curl around the rail, with a folded return on
  // each end so that the straps remain attached in an oblique view.
  for(const [index,x] of [[0,.805],[1,.195]]){
    section('straps',8,10,(u,v)=>flaps[index](x+.124*(u-.5),
      .925+.13*sin(v*PI),3+index*1.4+3.92*cos(v*PI)))
  }
}
