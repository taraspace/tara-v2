import {Vector3} from 'three'
import {bodyColliders} from './cloth-contact.js'
import {grid,mix,smooth,bell,crease,settle,snap,tape,binding} from './sand-finish.js'

const {sin,cos,PI,sqrt}=Math

// The four quarters share a rise down the centre and turn into independent
// leg openings at the fork. The front and rear hems curve up to a short vent.
export function sandShorts(b,body,frame,item){
  const {fit}=item.regions.whole
  const hip=body.jointNames.indexOf('thigh_l')*3
  const mm=(b.waist-frame.joints[hip+1])/186
  const width=frame.joints[hip]/mm/86.4
  const ease=fit.ease*.8+fit.offset-3
  const n=56,m=56,fork=46,panels=[]
  for(const sign of [-1,1])for(const face of [1,-1]){
    const front=face>0,flip=sign===face
    const panel=grid(b,'jersey',n,m,(u,v,i,j)=>{
      const a=u*PI*.5,r=sin(a),s=cos(a),out=Math.max(0,(u-.68)/.32)
      const top=-114+30*r*r+(front?0:38*s*smooth(s/.31)*(1-smooth((j-20)/23)))+(item.regions.waistband.fit.height-50)*.7
      const split=smooth((j-41)/15)
      const hem=-308+28*u+(front?3:-8)*sin(PI*u)
        +(front?44:44-17*split)*(1-sqrt(Math.max(0,1-out*out)))-(fit.length-100)*1.5
      const y=mix(top,hem,v)
      const h=-y
      const shape=smooth((h-95)/160)
      const center=mix(21,1,smooth((h-80)/132))
      const side=121+52*(1-Math.exp(-Math.max(0,h-61)/99))+4*shape
      const depth=front?122-.066*h+10*shape-13*bell((h-233)/42)*bell(u/.23):-46-66*smooth((h-59)/164)
        +26*bell((h-218)/77)*bell(u/.225)
      const leg=smooth((j-32)/14)
      const around=PI*u
      // Fan the inseam out from the crotch. A continuous strip bridges
      // the two legs until the last ten courses.
      const inner=9*smooth((j-fork)/(m-fork))
      const x=mix(side*r,mix(inner,side,.5-.5*cos(around)),leg)
      const legZ=front?119:-93+21*smooth((h-270)/45)
      const z=mix(mix(center,depth,sqrt(1-r**2.55)),mix(center,legZ,sin(around)),leg)
      const relief=ease+1.7*bell((j-9)/1.6)
        +(front?4.4:0)*out*out*split
      const angle=mix(a,around-PI/2,leg)
      return new Vector3(sign*mm*(x*width+relief*sin(angle)*smooth(u/.28)),
        b.waist+y*mm,mm*(z+face*relief*cos(angle)+(front?0:13)*out*out*split))
    },flip)
    // Negative ease through the lower seat takes up excess length. Stop
    // at the thigh turn so both copies of the inseam stay sewn.
    panel.fitWeight=(u,v)=>front?0:smooth((v-.19)/.27)*smooth((1-u)/.15)*smooth(u/.22)*.82
    panel.front=front
    panel.fold=(u,v,p)=>{
      const h=(b.waist-p.y)/mm,r=Math.abs(p.x)/mm/168
      const d=h+44*r+sign*5*sin(4*r)
      const tension=front?
        2.8*crease((d-183)/7)+4.1*crease((d-215)/8)+5.5*crease((d+14*r-251)/7.4)
          +4.35*crease((d+48*r-279)/7.2)*bell((r-.31)/.245)
          +2.1*crease((d-281)/5.6)*bell((r-.18)/.2):
        0
      const gather=front?1.55*crease((d-194)/6)*bell((u-.66)/.21):
        (2.55*crease((h+42*(1-u)-228)/7)+1.65*crease((h-53*(1-u)-241)/8))*bell((u-.92)/.13)
      return gather*smooth((1-u)/.05)+tension*bell((r-.49)/.41)*smooth(r/.14)*smooth((1-u)/.14)
        *smooth((v-.16)/.09)*smooth((1-v)/.14)
    }
    panels.push(panel)
  }
  settle(b,panels,bodyColliders(body,frame)[0].tree,Math.max(.0026,fit.offset*.001))
  let join
  for(const rows of panels){
    const side=rows.flip?-1:1
    const outer=rows.map(row=>row[n])
    // Run over the split point without taking its three-way vertex
    // normal into the rolled binding.
    for(let j=35;j<49;j++){
      const t=(j-35)/14,a=outer[35],c=outer[49]
      outer[j]={p:a.p.clone().lerp(c.p,t),normal:a.normal.clone().lerp(c.normal,t).normalize()}
    }
    // A faced waistband with a rolled lip and a fine twin seam below it.
    grid(b,'waistband',n,10,(u,v,i,j)=>{
      const p=rows[Math.min(j,8)][i]
      return p.p.clone().addScaledVector(p.normal,[1,1.45,1.2,1,1,1,1.1,1.3,1.65,1,.1][j]*.001)
    },rows.flip)
    tape(b,'waistband',rows[0],5,side)
    tape(b,'waistband',rows[8],3.6,side,false,1.95)
    const front=rows.front
    // The front tape runs up to the waistband. The rear is tucked under
    // that turn, leaving a small open vent instead of a squared-off join.
    const edge=front?[...rows[m],...outer.slice(8,m).reverse()]:rows[m]
    if(front)join=binding(b,edge,-side,n)
    else {
      const back=edge.slice()
      const end=join.p.clone().addScaledVector(join.normal,-.0035)
      for(let k=0;k<7;k++){
        const t=1-k/7,v=edge[n-k]
        const p=v.p.clone().addScaledVector(end.clone().sub(edge[n].p),smooth(t))
        // Keep the folded edge and the panel it encloses coincident.
        const delta=p.clone().sub(v.p)
        for(let j=0;j<8;j++){
          const q=rows[m-j][n-k]
          q.p.addScaledVector(delta,smooth(1-j/8)).toArray(b.positions,3*q.id)
        }
        back[n-k]={p,normal:v.normal.clone().lerp(join.normal,t).normalize()}
      }
      binding(b,back,-side,Infinity)
    }
    for(let j=9;j<=m;j++)for(let i=0;i<=n;i++){
      const v=rows[j][i],d=v.p.distanceTo(rows[m][i].p),distanceSide=v.p.distanceTo(outer[j].p)
      const shadow=.51*bell((d-.009)/.003)+.55*bell((distanceSide-.005)/.004)+.62*bell((j-8)/1.75)
        +.54*bell((i-n)/3)*bell((j-19)/2)+.23*smooth((i-43)/10)*bell((j-46)/7)
        +(front ? .54 : .18)*smooth((j-28)/20)*(1-smooth(i/24))
      b.occlusion[v.id]=Math.min(.84,shadow+b.occlusion[v.id])
    }
    if(front)snap(b,outer[18],.0068,.0038)
    if(rows.flip){
      tape(b,'seams',rows.slice(8,fork+1).map(r=>r[0]),1.7,side,false)
    }
  }
}
