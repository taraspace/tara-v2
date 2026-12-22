import {Vector3,CatmullRomCurve3} from 'three'
import {jacketBuilder} from '../jacket-builder.js'
import {mix,smooth,bell} from '../sand-finish.js'
export {pose} from './highTops-pose.js'

const leather=(name,color,roughness=.44,metalness=0)=>({name,fabric:'leather',color,
  material:{roughness,metalness,weaveTiling:8,weaveContrast:.18,weaveNormalStrength:.27}})

export const regions={
  whole:{...leather('Whole','#191a19'),fit:{height:50,ease:0}},
  upper:leather('Leather','#191a19'),
  facing:leather('Facings','#1d1e1e',.54),
  rubber:leather('Lug soles','#252522',.89),
  thread:leather('Topstitch','#685f55',.83),
  hardware:leather('Hardware','#817d75',.36,.87),
  cords:{name:'Laces',fabric:'jersey',color:'#1e201d',material:{roughness:.74}}
}

const {PI,sin,cos,abs,min,max}=Math
const tau=2*PI
const vec=(x,y,z)=>new Vector3(x,y,z)
const up=vec(0,1,0)

// Sections around the last from the welt to the collar, in millimetres.
// Height, front, back, half breadth, extra forefoot breadth, lateral shift.
const last=[
  [-7,186,-51,41.6,9,5],[7,188,-52,41.5,9,5],[18,186,-52,41,9,5],
  [28,182,-52,40,7,5],[37,171,-51,39,6,5],[42,153,-50,37,5,5],
  [45,130,-49,36,4,5],[50,108,-48,36,3,5],[62,85,-47,36,2,4],
  [79,65,-46,36,0,4],[95,54,-46,35,0,4],[112,47,-47,34,0,4],
  [130,43,-48,33.2,0,5],[155,42,-49,33.8,0,6],[185,42,-50,36.4,0,6],
  [215,44,-54,40.6,0,6],[300,52,-65,50,0,6]
]
function section(h){
  const i=last.findIndex(row=>h<row[0])-1
  const a=last[max(0,i-1)],b=last[i],c=last[i+1],d=last[min(last.length-1,i+2)]
  const t=(h-b[0])/(c[0]-b[0])
  return b.map((v,j)=>mix(v,c[j],smooth(t))+
    (c[0]-b[0])*t*(1-t)*((1-t)*(c[j]-a[j])/(c[0]-a[0])-t*(d[j]-v)/(d[0]-b[0])))
}

// The foot's heading comes from the ball joint. Measure the shoe size on
// the live wearer, leaving the lug profile and eyelet counts unchanged.
function sizing(body,frame,sign){
  const joint=name=>vec().fromArray(frame.joints,body.jointNames.indexOf(name+(sign===1?'_l':'_r'))*3)
  const ankle=joint('foot'),axis=joint('ball').sub(ankle)
  axis.y=0
  axis.normalize()
  const p=frame.positions,k=.001*(frame.stature/169)
  let floor=ankle.y,toe=0,heel=0,inside=0,outside=0,calf=0
  for(let i=0;i<p.length;i+=3){
    if(p[i]*sign<0||p[i+1]>ankle.y+160*k)continue
    const dx=(p[i]-ankle.x),dz=p[i+2]-ankle.z
    const x=sign*(axis.z*dx-axis.x*dz),z=axis.z*dz+axis.x*dx
    if(p[i+1]>ankle.y+50*k)calf=max(calf,x-6*k,6*k-x)
    if(p[i+1]>ankle.y+16*k)continue
    floor=min(floor,p[i+1]);toe=max(toe,z);heel=max(heel,-z)
    outside=max(outside,x);inside=max(inside,-x)
  }
  const width=max(.8*k,(outside+inside)/91),height=max(.8*k,(ankle.y-floor)/77)
  const fitted=vec()
  return ({x,y,z})=>{
    x=sign*x*mix(width,max(width,calf/37),smooth((y-100)/100))
    z*=z>0?toe/176:heel/45
    return fitted.set(ankle.x+x*axis.z+z*axis.x,floor+y*mix(height,k,smooth((y-100)/85)),ankle.z+z*axis.z-x*axis.x)
  }
}

// Each last is symmetric across the pair. Keep only the latest cut
// per style and fit its two halves independently on each body refit.
const patterns=new Map()
export function cut(b,body,frame,item){
  const {height,ease}=item.regions.whole.fit
  const cached=patterns.get(item.type)
  if(!cached||cached.height!==height||cached.ease!==ease){
    const local=jacketBuilder({})
    local.occlusion=[]
    boot(local,item)
    patterns.set(item.type,{height,ease,...local.finish(),shade:local.occlusion})
  }
  const {positions,regions,uv,indices,shade}=patterns.get(item.type)
  const p=vec()
  for(const sign of [1,-1]){
    const world=sizing(body,frame,sign)
    const start=b.regions.length
    for(let i=0;i<regions.length;i++){
      if(b.occlusion)b.occlusion[start+i]=shade[i]
      b.vertex(regions[i],world(p.fromArray(positions,i*3)),uv[2*i]*.001,uv[2*i+1]*.001)
    }
    for(let i=0;i<indices.length;i+=3){
      const a=start+indices[i],c=start+indices[i+1],d=start+indices[i+2]
      if(sign>0)b.tri(a,c,d)
      else b.tri(a,d,c)
    }
  }
}

function boot(b,item){
  const short=item.type==='buckles',tall=item.type==='strider'
  const {height,ease}=item.regions.whole.fit
  const top=(short?168:tall?244:210)+(height-50)*.38
  const slack=max(-2,min(13,ease*.4))
  function grid(key,n,m,point,reverse=false,shade,center=false){
    const previous=vec()
    for(let j=0;j<=m;j++)for(let i=0;i<=n;i++){
      const p=point(i/n,j/m,i,j),id=b.vertex(key,p,0,0)
      b.occlusion[id]=shade?min(1,shade(i/n,j/m,p,i,j)):0
      const arc=(prev,c)=>b.uv[2*prev+c]+p.distanceTo(previous.fromArray(b.positions,prev*3))
      if(i)b.uv[2*id]=arc(id-1,0)
      if(j)b.uv[2*id+1]=arc(id-n-1,1)
      if(i&&j){
        const a=id-n-2
        if(reverse)b.quad(a,id-1,id,a+1)
        else b.quad(a,a+1,id,id-1)
      }
    }
    // Measure vamp UVs from the centre seam rather than the outside,
    // which shrinks quickly as the last turns up into the shaft.
    if(center){
      const start=b.regions.length-(n+1)*(m+1)
      for(let j=0;j<=m;j++){
        const first=start+j*(n+1),mid=b.uv[2*first+n]
        for(let i=0;i<=n;i++)b.uv[2*(first+i)]-=mid
      }
    }
  }
  // A swept round section, with a transported frame for the lace loops.
  function pipe(key,path,radius,count,steps=6){
    let previous
    const points=Array.from({length:count+1},(_,i)=>path(i/count))
    const rings=points.map((p,i)=>{
      const tangent=points[min(count,i+1)].clone().sub(points[max(0,i-1)]).normalize()
      const y=vec().crossVectors(tangent,previous??(abs(tangent.y)<.95?up:vec(1,0,0))).normalize()
      const x=previous=vec().crossVectors(y,tangent)
      return {p,x,y}
    })
    grid(key,steps,count,(u,v,i,j)=>{
      const {p,x,y}=rings[j]
      return p.clone().addScaledVector(x,radius*cos(u*tau)).addScaledVector(y,radius*sin(u*tau))
    })
  }
  function surface(t,h,lift=0,pressed=false){
    const [,front,back,width,ball,shift]=section(h)
    const x=sin(t),z=cos(t),foot=1-smooth((h-25)/55)
    const size=slack*smooth((h-40)/50)
    const angle=abs(Math.atan2(x,z))
    const fold=(a,w)=>bell(a/w)
    // Compressed grain fans out from either side of the flex point. The
    // loose upper piles above the ankle and breaks under the instep strap.
    const outer=x>0?1:-1
    const ankle=h+17*z+8*z*z+outer*4
    const ripples=x*x*((2.6*fold(ankle-90,7)-1.75*fold(ankle-81,5)
      +1.65*fold(ankle-74,6))*fold(angle-1.45,.74)
      +(1.8*fold(h-102-25*z,6)-1.45*fold(h-108-24*z,4))*fold(angle-2,.79)
      +1.25*fold(h-64-11*z,5)*fold(angle-2.25,.54)
      -1.6*fold(ankle-116,16)+1.24*fold(h-93+23*z,4)*fold(angle-2.25,.62))
    const liftTotal=lift+size+(pressed?0:ripples)
    const heel=(short?6.3:tall?6:4.8)*smooth((.18-z)/.56)*(1-smooth((h-2)/41))
    const toe=(short?10.8:tall?13:11.6)*smooth((z-.45)/.5)
    // Narrow the medial waist while retaining the full outside joint.
    const waist=smooth((z+.14)/.3)*(1-smooth((z-.35)/.4))*(1-smooth((h-18)/26))
    const toeFit=(short||tall?1:.62)*waist
    const instep=x<0?4.4-1.8*smooth((h+4)/13):.48
    const breadth=width+ball*smooth((z+.28)/.74)+foot*(19*z*z-1.2*z-toe-heel)-toeFit*(instep+.22*max(0,lift))
    const side=shift-8*foot*smooth((z-.44)/.56)
    const reach=(1-smooth((h-16)/28))*(short?6:tall?-2.9:9)*smooth((z-.5)/.5)
    // The Achilles narrows above the stiff heel counter.
    const hollow=smooth((-z-.24)/.66)*(4.2*fold(h-117,23)-2.95*fold(h-77,14))
    const rolled=-(.8*fold(h-15,8)+3*fold(h-28,10))*smooth((z-.67)/.33)
    const depth=mix(back,front,(z+1)/2)+z*liftTotal+reach+hollow+rolled
      -2.4*smooth((z-.27)/.7)*fold(h-126,18)
    const strike=(1-smooth((h-12)/41))*smooth((depth-116)/73)
    // Toe spring and the paired compression lines behind the cap.
    const crease=depth+6*x*x-3*x
    const pinch=(.76*fold(crease-125,2.7)-.63*fold(crease-120,3.3)
      +.55*fold(crease-114,3.3))*z*smooth((h-19)/21)
    const shoulder=.31*sin(.235*depth+2*x)*fold(h-24,10)*smooth((z-.37)/.4)
    // A separate toe puff holds the rounded crown over the forefoot.
    // Blend its height into the vamp ahead of the flex lines.
    const puff=(short?7.6:tall?6.7:8.5)*smooth((depth-79)/64)*smooth((h+6)/23)
    const y=h+strike*(short?10.4:tall?9.7:10.2)+puff-pinch+shoulder
    return vec(side+x*(breadth+liftTotal),y,depth)
  }
  // Lay the fittings on the sloping instep using the actual surface normal.
  function seat(t,h,lift,pressed=false){
    const sample=(t,h)=>surface(t,h,0,pressed)
    const across=sample(t+.003,h).sub(sample(t-.003,h))
    const along=sample(t,h+.08).sub(sample(t,h-.08))
    return sample(t,h).addScaledVector(across.cross(along).normalize(),lift)
  }
  const rim=t=>top-3*sin(t)**2-5*bell(t/.3)
  grid('upper',76,72,(u,v)=>{
    const t=(2*u-1)*PI
    return surface(t,mix(-5,rim(t),v**1.46))
  },false,(u,v,p)=>.87*(1-smooth((p.y-welt(p.z))/5))+.42*bell((p.z-132)/3),true)
  // The inside of the collar returns into the boot.
  grid('upper',64,4,(u,v,i,j)=>{
    const t=(2*u-1)*PI
    return surface(t,rim(t)+[0,.9,.7,-1,-16][j],[0,-1,-2,-3,-3][j])
  })

  const heights=tall?[53,63,78,93,113,135,154,173,190,224]:[53,63,77,96,119,143,167,188]
  const radius=h=>.65-.05*bell((h-75)/24)+.043*smooth((h-150)/55)
  const stations=heights.map(h=>mix(53,top-21,(h-53)/(heights.at(-1)-53)))
  const rows=stations.length-(tall?1:0)

  sole()
  quarters()
  if(!short)laces()
  if(short||tall){
    strap(top-(short?31:36),false)
    strap(73,true)
  }

  // A cupsole rises around the heel counter. The toe curves up in front
  // of the ball, with a flat strike surface at the ball and heel.
  function spring(z){return 13.4*max(0,(z-109)/86)**2+2.7*smooth((z-171)/27)}
  function welt(z){return 3.4+11.9*max(0,(z-109)/86)**1.48+19.6*(1-smooth((z+48)/153))}
  function sole(){
    // Outward distance, drop from the welt, shade in the moulded grooves.
    const lip=[[0,0,.6],[1,0,.5],[3,-.6,.2],[4.3,-.9,0],[4.7,-1.7,0],[4.6,-3,.1],
      [3.8,-3.6,.75],[3.8,-4.2,.85],[5,-4.8,.22],[5.4,-5.7,0],[5.5,-8,0]]
    const point=(t,d,y)=>{
      const p=surface(t,-4,d)
      p.y=y(p.z)
      p.z+=3.45*smooth((p.z-138)/56)*smooth((6-p.y)/27)
      return p
    }
    const base=z=>-25+spring(z)+24*(1-smooth((z+2)/73))
    const body=(t,j)=>{
      if(j<lip.length){
        const [d,drop]=lip[j]
        return point(t,d,z=>welt(z)+drop)
      }
      const k=j-lip.length
      return point(t,[5.3,5.1,4.4,0][k],z=>base(z)+[1.3,.4,0,0][k])
    }
    grid('rubber',120,lip.length+3,(u,v,i,j)=>body(u*tau,j),true,
      (u,v,p,i,j)=>lip[j]?.[2]??(j===lip.length+3? .65:.05))
    grid('rubber',60,2,(u,v)=>body(PI*u,lip.length+3).lerp(body(-PI*u,lip.length+3),v),true,()=>.7)
    // The stitch line stands proud of the recessed welt. Keep a second
    // bead below it to catch the glancing light on the rounded moulding.
    pipe('rubber',u=>point(u*tau,5.41,z=>welt(z)-6.22),.64,144,5)
    pipe('thread',u=>point(u*tau,4.89,z=>welt(z)-3.55),.77,148,6)

    // Distribute the recesses by walked distance along the sole, keeping
    // the treads the same width where the toe and heel turn the corner.
    for(const heel of [false,true]){
      // End the heel at the ankle and the tread at the ball.
      const end=Math.acos(((heel?0:65)-67)/119)
      const a=heel?end:-end,z=heel?tau-end:end,n=heel?11:21
      const length=[0]
      let prev=body(a,lip.length)
      for(let j=1;j<=200;j++){
        const p=body(mix(a,z,j/200),lip.length)
        length[j]=length[j-1]+p.distanceTo(prev)
        prev=p
      }
      const angle=u=>{
        const dist=length[200]*u
        const j=max(1,length.findIndex(x=>x>=dist))
        return mix(a,z,(j-1+(dist-length[j-1])/(length[j]-length[j-1]))/200)
      }
      const floor=z=>-33+spring(z)+.9*bell((z+4)/9)+4.2*smooth((-z-26)/32)+1.85*bell((z-64)/8)
      const tread=(t,inset,h)=>{
        const p=point(t,5.15-inset,z=>floor(z)+h)
        if(heel){
          p.z+=2.6*smooth((-p.z-34)/23)*(1-smooth(h/11))
          p.z+=3.25*smooth((p.z+17)/14)*smooth((h-20)/15)
        }
        return p
      }
      if(heel){
        const block=[[5.35,38],[5.24,16],[5.1,8],[4.5,8]]
        grid('rubber',44,3,(u,v,i,j)=>tread(mix(a,z,u),5.15-block[j][0],block[j][1]),true)
        // Close the leading face from the waist of the sole to the
        // strike plane. Keep the inner tread hidden behind the bevel.
        const bevel=[[5.35,38],[5.12,23],[5.08,11],[5,2],[4.8,1],[3.6,.42]]
        grid('rubber',12,5,(u,v,i,j)=>{
          const [d,h]=bevel[j]
          const p=tread(z,5.15-d,h).lerp(tread(a,5.15-d,h),u)
          p.z+=1.7*sin(PI*u)-1.37*smooth((j-3)/2)
          return p
        },true,()=>.34)
        grid('rubber',22,1,(u,v)=>tread(mix(a,PI,u),.62,8).lerp(tread(mix(z,PI,u),.62,8),v),true,()=>.7)
      }
      // Raised lateral bars join a central footbed rather than tapering
      // all the way to the middle, where the tread is kept broad and flat.
      const mid=heel?PI:0
      const trim=p=>{
        p.z=heel?min(-2.68,p.z):max(64,p.z)
        return p
      }
      const inset=(t,h)=>{
        const p=trim(tread(t,9.5,h))
        if(heel)p.z=min(-4,p.z)
        return p
      }
      grid('rubber',40,1,(u,v)=>inset(mix(a,z,u),mix(9,.85,v)),true,()=>.94)
      grid('rubber',1,1,(u,v)=>inset(u?a:z,mix(9,.85,v)),true,()=>.94)
      grid('rubber',20,1,(u,v)=>inset(mix(a,mid,u),.85).lerp(inset(mix(z,mid,u),.85),v),true,()=>.35)
      // Narrow grooves continue partway under each edge. Inner ribs
      // bridge the gap, giving a solid contact patch in raised-foot poses.
      const relief=[[.119,0,9],[.138,0,1.25],[.153,.7,.23],[.179,1.35,0]]
      for(let i=0;i<n;i++){
        const corner=(u,v,j)=>{
          const [gap,inset,h]=relief[j]
          const t=angle((i+mix(i?gap:0,i===n-1?1:1-gap,u))/n)
          const p=tread(t,inset,h)
          const outside=p.z
          p.x-=v*11.6*sin(t)
          p.z-=v*11.6*cos(t)
          p.y+=floor(p.z)-floor(outside)-(heel?0:v*3.3*smooth((p.z-155)/30))
          return trim(p)
        }
        grid('rubber',10,3,(u,v,k,j)=>{
          const x=k<=4?k/4:k===5?1:k<=9?(9-k)/4:0
          return corner(x,k>=5&&k<=9?1:0,j)
        },true,(u,v,p,k)=>k>4? .94:k===0||k===4? .27:0)
        grid('rubber',4,1,(u,v)=>corner(u,v,3),true,()=>.08)
      }
    }
  }
  function quarters(){
    // The cap seam curves down behind the toe crown and is pressed flat.
    const cap=(u,d,lift)=>{
      const a=2*u-1,h=mix(46+d,-4,a*a)
      const [,front,rear]=section(h)
      const z=section(46+d)[1]-5*a*a+2*a
      const t=Math.sign(a)*Math.acos(min(1,(2*z-front-rear)/(front-rear)))
      return seat(t,h,lift)
    }
    pipe('upper',u=>cap(u,0,.12),.51,56)
    pipe('thread',u=>cap(u,.31,.12),.19,56,4)
    // The padded tongue rolls toward the leg behind both facings.
    const tongue=(u,v)=>{
      const x=2*u-1,t=x*.5
      const h=mix(51,top+6-6*x**4,v)
      const folds=.74*bell((h-71+3*x)/3)+1.2*bell((h-91+2*x)/5)
        -.72*bell((h-98-5*x)/4)+.87*bell((h-105+6*x)/4)
      // Skive the edges where the tongue slips behind the facings.
      const trim=(1.55+folds)*smooth((abs(x)-.56)/.34)
      return seat(t,h,-.5+(2.55+folds+2.13*(1-x*x)-trim)*smooth(v*21))
    }
    // The folded tongue is recessed between the facings. Estimate
    // contact from the same paired eyelet rows as the crossed cords.
    grid('facing',16,42,tongue,false,(u,v)=>{
      const x=abs(2*u-1),h=mix(51,top+6-6*x**4,v)
      const side=.96*smooth((x-.16)/.44)
      if(short)return max(side,.73*bell((h-top+30)/16),.74*bell((h-86)/18))
      let contact=0
      for(let i=1;i<rows;i++){
        const t=.5-.25*x/radius(stations[i])
        const line=a=>mix(stations[i-1],stations[i],a)-1.4*sin(PI*a)
        contact=max(contact,bell((h-line(t))/3.8),bell((h-line(1-t))/3.8))
      }
      const throat=smooth((top-h-(tall?21:7))/16)
      return max(side,throat*(.61+.38*contact))
    })
    pipe('facing',u=>tongue(u,1),1.16,22)
    for(const side of [-1,1]){
      // Cut the seam in profile, then solve its position on the turning
      // last. This keeps the double stitching smooth under the instep.
      const curve=new CatmullRomCurve3([
        [100,52],[101,48],[100,44],[98,39],[95,34],[92,30],[87,29],[71,31],
        [56,32],[44,30],[35,27],[26,22],[17,15],[9,9],[-13,8],[-34,9],[-52,9]
      ].map(([z,h])=>vec(z,h,0)))
      const edge=(u,v,d=2.55)=>{
        const base=curve.getPoint(u)
        const [,front,back]=section(base.y)
        const root=Math.acos(min(1,max(-1,(2*base.x-front-back)/(front-back))))
        const h=mix(base.y,top,v)
        const open=.33+.1*smooth((h-top+21)/16)+.036*bell((h-73)/15)
        const t=side*(mix(root,mix(.34,PI,u),smooth((h-52)/58))+
          (open-.34)*(1-smooth(u*4)))
        const lip=bell((u-.012)/.026)*.72+bell((v-.983)/.012)*.68
        const y=h-smooth(v*2)*(6*bell(u/.081)+4*sin(t)**2+2.6*smooth(u*2))
        return seat(t,y,(d+lip)*smooth((h-7)/15))
      }
      grid('facing',48,44,(u,v)=>edge(u,v),side<0,
        (u,v,p)=>.6*bell(v/.025)+.52*bell((u-.07)/.042)+.6*(1-smooth((p.y-welt(p.z))/6)))
      pipe('facing',u=>edge(u,0),1.45,64)
      // Offset in the local tangent plane so both stitch rows remain
      // parallel around the tightly curved lower corner of the facing.
      const stitch=(u,d)=>{
        const tangent=edge(min(1,u+.006),0).sub(edge(max(0,u-.006),0)).normalize()
        const normal=edge(u,0,3).sub(edge(u,0,2)).normalize()
        return edge(u,0,2.65).addScaledVector(normal.cross(tangent).normalize(),side*d)
      }
      for(const d of [1.9,3.75])pipe('thread',u=>stitch(u,d),.38,64,4)
      pipe('facing',v=>edge(0,v),1.21,46)
      pipe('facing',u=>edge(u,1),1.17,48)
      pipe('thread',u=>edge(u,.976,3.07),.26,48,4)
      pipe('thread',v=>edge(.021,v,3.21),.24,46,4)
      // A doubled eyestay runs up each side of the throat. It is cut
      // on the bias over the instep, then straightens along the shaft.
      if(!short){
        const stay=(u,v,offset=0)=>{
          const bottom=53-16*(1-(1-u)**1.8)
          const [,toe,heel]=section(bottom)
          const z=98-13*u+2*sin(PI*u)
          const low=Math.acos(min(1,(2*z-toe-heel)/(toe-heel)))
          const y=mix(bottom,top-10+4*sin(PI*u),v)
          const high=mix(.32+.095*smooth((y-top+27)/16),.925,u)
          const t=side*mix(low,high,smooth((y-bottom)/43))
          const crown=.9*sin(PI*u)*(.57+.65*bell((y-64)/24))
          return seat(t,y,3.74+crown+offset)
        }
        grid('facing',12,44,(u,v)=>stay(u,v),side<0,
          (u,v)=>.8*bell(u/.265)+.5*bell((u-.99)/.094)+.47*bell(v/.021))
        pipe('facing',v=>stay(1,v),.69,44)
        pipe('thread',v=>stay(.906,v,.14),.32,44,4)
        pipe('facing',u=>stay(u,0),.69,14)
        pipe('thread',u=>stay(u,.008,.19),.31,14,4)
        pipe('facing',u=>stay(u,1),.65,14)
      }
      // The counter turns up toward the backstay from the hollow of the arch.
      const heel=(u,v)=>{
        const h=mix(9,17+53*smooth((u+.09)*1.12),v)
        const t=mix(2.11,PI,u)-.23*bell((u-.35)/.32)
        return surface(side*t,h,4.45*smooth((h-11)/19))
      }
      grid('facing',24,14,heel,side<0,(u,v,p)=>.8*(1-smooth((p.y-welt(p.z))/6)))
      pipe('facing',u=>heel(u,1),.86,26)
      pipe('thread',u=>heel(u,.935),.27,26,4)
    }
    const strip=(u,v)=>surface(PI+(u-.5)*.38,mix(66,top-2,v),3.7)
    grid('facing',4,14,strip)
    for(const u of [.09,.91])pipe('thread',v=>strip(u,v),.28,18,4)

    // Double thickness webbing, with a generous radius where it folds.
    const tab=new CatmullRomCurve3([[0,-25],[3,-3],[8,10],[13,11],[15,7],[13,0],[3,-12]].map(([z,h])=>{
      const p=surface(PI,top+h,3)
      p.z-=z
      return p
    }))
    grid('cords',5,20,(u,v)=>tab.getPoint(v).add(vec((u-.5)*15,0,-sin(u*PI))))
    for(const s of [-1,1])pipe('cords',v=>tab.getPoint(v).add(vec(s*7.5,0,0)),1.2,20)
  }
  function laces(){
    // Follow the bend of the vamp. Leave the last eyelet on the tall
    // boot open above the upper strap and tie off at the row below it.
    for(const h of stations)for(const s of [-1,1]){
      const t=s*radius(h),origin=seat(t,h,4.72)
      const normal=origin.clone().sub(surface(t,h)).normalize()
      const x=surface(t+.01,h).sub(surface(t-.01,h)).normalize()
      const y=normal.clone().cross(x)
      const rim=(u,r,d)=>origin.clone().addScaledVector(x,r*cos(u*tau))
        .addScaledVector(y,r*sin(u*tau)).addScaledVector(normal,d)
      // Countersunk dark throat inside the rolled metal washer.
      grid('cords',14,2,(u,v)=>rim(u,3.5*v,.71*v),false,()=>1)
      pipe('hardware',u=>rim(u,3.94,.68),1.04,14,6)
    }
    const base=stations[0]
    pipe('cords',u=>seat(radius(base)*(2*u-1),base,5.3+1.45*sin(u*PI)),2.06,16)
    for(let i=1;i<rows;i++)for(const s of [-1,1]){
      // Bow the crossing slightly away from the tongue. Alternate which
      // strand lies above the other, separating the cords at the crossing.
      const upper=(i%2===0)===(s>0)
      pipe('cords',u=>{
        const h=mix(stations[i-1],stations[i],u)-1.4*sin(PI*u)
        const t=s*mix(radius(stations[i-1]),-radius(stations[i]),u)
        const bridge=smooth(min(u,1-u)*7)
        return seat(t,h,5.1+bridge*(1.79+(upper?3.8:0)*sin(u*PI)**2))
      },2,18)
    }
    const knot=seat(0,top-(tall?41:28),tall?15:12)
    for(const s of [-1,1]){
      const anchor=seat(s*radius(stations[rows-1]),stations[rows-1],5.25)
      const offset=(x,y,z)=>vec(x*s,y,z).multiplyScalar(tall? .69:1).add(knot)
      const tie=new CatmullRomCurve3([anchor,anchor.clone().add(vec(0,1,5.5)),offset(1,.5,0),
        offset(-6,-1,2),offset(-3,-4,5),offset(15,-2,2),offset(30+4*s,-16,-4+s*3),
        offset(37+s*2,-36-6*s,3),offset(26,-35-5*s,6),offset(17,-17,4),offset(5,-3,5),
        offset(0,2,7),offset(-3,5,4),offset(-9,-2,5),offset(-23,-34+9*s,8+s*4),offset(-34,-79+9*s,19)])
      pipe('cords',u=>tie.getPoint(u),1.89,78)
      pipe('cords',u=>tie.getPoint(.978+.022*u),2.17,4)
    }
  }
  function strap(h,incline){
    const t0=incline?1.09:short?1.36:1.47,width=short?(incline?24:21):18
    const start=incline?-1.61:-PI,end=incline?1.54:PI
    const centerline=(t,d)=>{
      const y=h+(incline?26*(cos(t)-.5):3.55*cos(t-.5))
      const pad=(short? .21:5)*bell(t/.54)
      return seat(t,y,d+pad,true)
    }
    // Offset the strap in its own tangent plane to keep a uniform edge
    // width over the rise of the instep. The skived end folds under the pin.
    const point=(t,l,d)=>{
      const axis=centerline(t+.095,d).sub(centerline(t-.095,d)).normalize()
      const normal=centerline(t,5).sub(centerline(t,4)).normalize()
      const span=normal.clone().cross(axis).normalize()
      const bevel=.5*bell((abs(l)-width*.5+1.3)/1.25)
      return centerline(t,d).addScaledVector(span,l).addScaledVector(normal,bevel-.001*l*l)
    }
    const sample=(u,v,inset=0)=>{
      const t=mix(start,end,u),l=width*(v-.5)
      const under=incline?1.4*(1-smooth(u*11))+.8*(1-smooth((1-u)*11)):0
      return point(t,l,6.35-under-inset+(incline?2.25*bell((abs(t)-1.07)/.48):0))
    }
    grid('upper',56,8,(u,v)=>sample(u,v),false,
      (u,v)=>.48*bell((mix(start,end,u)-t0)/.33)+.17*bell(min(v,1-v)/.16))
    for(const v of [0,1]){
      grid('facing',56,1,(u,j)=>sample(u,v,j*2.85),v===0,(u,j)=>.84*j)
      pipe('facing',u=>sample(u,v),.82,56)
      pipe('thread',u=>sample(u,mix(.118,.882,v)),.19,56,4)
    }
    if(incline)for(const u of [0,1]){
      grid('facing',8,1,(v,j)=>sample(u,v,j*3.8),u===1,(v,j)=>.8*j)
    }
    const tip=(u,v,inset=0)=>{
      const x=v*2-1
      const t=mix(t0-.32,t0+.64,u)-.15*(1-Math.sqrt(1-.99*x*x))*smooth((u-.64)/.36)
      return point(t,width*.482*x,(incline?10.27:8)-inset+.78*bell((u-.66)/.15))
    }
    // Continue the same strap grain underneath the buckle.
    const first=b.regions.length
    grid('upper',18,10,(u,v)=>tip(u,v),false,(u,v)=>.77*bell((u-.34)/.28))
    for(let i=first;i<b.regions.length;i++)b.uv[2*i]+=(t0-.32-start)*39
    grid('facing',10,1,(v,j)=>tip(1,v,j*2.3),true,(v,j)=>.8*j)
    pipe('facing',v=>tip(1,v),.89,12)
    for(const v of [0,1]){
      grid('facing',18,1,(u,j)=>tip(u,v,j*2.3),v===0,(u,j)=>.8*j)
      pipe('facing',u=>tip(u,v),.76,18)
    }
    const horizontal=centerline(t0+.2,7).sub(centerline(t0-.2,7)).normalize()
    const normal=centerline(t0,7).sub(centerline(t0,5)).normalize()
    const vertical=normal.clone().cross(horizontal).normalize()
    const center=centerline(t0,incline?12.94:10.79)
    const buckle=(x,y,d=0)=>center.clone().addScaledVector(horizontal,x)
      .addScaledVector(vertical,y).addScaledVector(normal,d)
    const a=short?13.3:11,bw=width*.51+2
    const round=n=>Math.sign(n)*abs(n)**.19
    // Forged frame with broad flats and a short, independently hinged tang.
    const frame=new CatmullRomCurve3(Array.from({length:24},(_,i)=>{
      const t=tau*i/24
      const x=round(cos(t)) * a
      return buckle(x,bw*round(sin(t)),-.94*(x/a)**2)
    }),true)
    // Fold the chape around the pin bar, leaving a slit for the tongue.
    for(const side of [-1,1]){
      const fold=(u,v)=>{
        const t=mix(-PI*.38,PI*.72,u)
        return buckle(-a-2.35*cos(t),side*mix(1.75,bw-3.5,v),-1.48+2.34*sin(t)-3*bell(u/.19))
      }
      grid('facing',14,3,fold,side<0)
      pipe('facing',u=>fold(u,1),.43,14)
    }
    pipe('hardware',u=>frame.getPointAt(u),short?2:1.76,36,8)
    pipe('hardware',u=>buckle(mix(-a-1,-a*.13,u),.43*sin(PI*u),2-3*u),1.25,7)
    pipe('rubber',u=>buckle(-a*.14,0,-.99+.7*u),1.95,2,8)
  }
}

// Warm-up includes the whole preset, even though only cut pieces draw.
// Share one program per swatch variant. The hardware uses the trim shader.
const piece={whole:0,upper:1,facing:2,thread:3,rubber:4,cords:5}
const reflection={whole:1,upper:.5,facing:.31,thread:.3,rubber:.29,cords:.77}

export function finish(material,region){
  if(!Object.hasOwn(piece,region))return
  const setup=material.onBeforeCompile,key=material.customProgramCacheKey
  material.customProgramCacheKey=()=>key.call(material)+'-boot'
  material.onBeforeCompile=(shader,renderer)=>{
    setup.call(material,shader,renderer)
    const amount=reflection[region]
    shader.uniforms.g_bootPiece={value:piece[region]}
    shader.uniforms.g_bootReflection={value:[amount,amount*.35]}
    shader.fragmentShader=`
      uniform int g_bootPiece;
      uniform vec2 g_bootReflection;
      bool bootHide(){return g_bootPiece==${piece.upper}||g_bootPiece==${piece.facing};}
    `+shader.fragmentShader
    shader.fragmentShader=shader.fragmentShader.replace('#include <lights_fragment_begin>',`
      if(g_bootPiece!=${piece.whole}&&(g_kind==FAB_LEATHER||g_kind==FAB_JERSEY)){
        material.specularColor*=mix(g_bootReflection.x,1.,metalnessFactor);
        material.specularF90*=mix(g_bootReflection.y,1.,metalnessFactor);
      }
      #include <lights_fragment_begin>
    `)
    shader.fragmentShader=shader.fragmentShader.replace('#include <opaque_fragment>',`
      if(g_diagnostic==0&&g_bootPiece==${piece.thread}){
        float phase=vFabricUV.y*258.;
        float stitch=sin(6.28318531*phase);
        float knot=smoothstep(-.93,-.44,stitch);
        outgoingLight*=mix(.77,.21+.79*knot,clothResolved(vec2(phase,0.)));
      }
      if(g_diagnostic==0&&g_bootPiece==${piece.rubber})outgoingLight*=1.-.79*smoothstep(.76,.98,vOcclusion);
      #include <opaque_fragment>
    `)
    shader.fragmentShader=shader.fragmentShader.replace('void main() {',`
      vec2 bootRelief(vec2 cell){
        vec2 f=fract(cell),w=f*f*(3.-2.*f);
        vec2 c=floor(cell);
        float a=clothRandom(c),b=clothRandom(c+vec2(1,0));
        float d=clothRandom(c+vec2(0,1)),e=clothRandom(c+1.);
        return 6.*f*(1.-f)*vec2(mix(b-a,e-d,w.y),mix(d-a,e-b,w.x));
      }
      void main() {
    `)
    // The waxed surface picks up the width of the Studio lights. The
    // burnished cap and the strips below the eyelets respond more sharply.
    // Keep the specular shoulder out of the dye and use the live shadows.
    // Fine grain and short irregular creases are evaluated in cut space.
    // Filter both scales as they become too small to sample reliably.
    shader.fragmentShader=shader.fragmentShader.replace('#include <lights_physical_fragment>',`
      if(g_bootPiece==${piece.rubber}&&g_kind==FAB_LEATHER&&!g_normalMapSet&&!g_weaveNormalMapSet){
        vec2 tool=clothUV*vec2(446.,220.);
        float ridge=sin(6.28318531*tool.x+.33*sin(tool.y))*clothResolved(tool);
        normal=normalize(normal+yarnBasis[0]*(ridge*.055*g_normalStrength));
        diffuseColor.rgb*=1.+.093*ridge;
      }
      if(bootHide()&&g_kind==FAB_LEATHER&&!g_normalMapSet&&!g_weaveNormalMapSet){
        vec2 cell=mat2(.91,.41,-.41,.91)*clothUV*554.;
        vec2 grain=bootRelief(cell);
        vec2 pore=clothUV*1260.;
        vec2 dimple=vec2(clothRandom(floor(pore)),clothRandom(floor(pore)+2.73))-.5;
        // The larger break of the hide stays visible as the pores
        // disappear at full-body magnification.
        vec2 crease=mat2(.96,-.28,.28,.96)*clothUV*vec2(286.,327.);
        crease+=.28*sin(.91*crease.yx+.37*sin(crease.xy));
        vec2 marks=bootRelief(crease)*clothResolved(crease);
        // Replace the low-frequency approximation as individual pores
        // resolve. Otherwise close views count the grain twice.
        float fine=clothResolved(cell);
        vec2 relief=.069*grain*fine+.117*dimple*clothResolved(pore)+mix(.088,.027,fine)*marks;
        diffuseColor.rgb*=1.+mix(.18,.085,fine)*marks.y;
        normal=normalize(normal+yarnBasis*vec3(relief*g_normalStrength,0.));
        if(!g_roughnessMapSet)roughnessFactor=clamp(roughnessFactor+.74*relief.y+.135*vOcclusion,.08,1.);
      }
      #include <lights_physical_fragment>
    `)
    const direct='RE_Direct_Physical(light,p,n,view,ccNormal,mat,reflected);'
    shader.fragmentShader=shader.fragmentShader.replace(direct,direct+`
      if(bootHide()&&g_kind==FAB_LEATHER){
        vec3 delta=reflect(-view,n)-light.direction;
        float height=dot(delta,viewMatrix[1].xyz);
        float gloss=1.-smoothstep(.25,.79,mat.roughness);
        float lacquer=exp(-12.5*dot(delta,delta)-36.*height*height);
        float response;
        if(g_bootPiece==${piece.upper}){
          float spread=exp(-3.8*dot(delta,delta)-15.*height*height);
          float cap=1.-smoothstep(.035,.082,abs(vFabricUV.x));
          float buff=smoothstep(.013,.021,vFabricUV.y)*(1.-smoothstep(.026,.038,vFabricUV.y));
          // The sealed finish thins out in welt recesses and stitched seams.
          float sealed=cap*buff*(1.-smoothstep(.002,.04,vOcclusion));
          response=(.066+.117*cap)*gloss*spread+1.64*sealed*gloss*gloss*lacquer;
        }else{
          float edge=smoothstep(.002,.012,vFabricUV.x)*(1.-smoothstep(.024,.047,vFabricUV.x));
          float polish=(.33+.67*edge)*(1.-smoothstep(.048,.146,vFabricUV.y));
          float soft=exp(-1.72*dot(delta,delta)-8.1*height*height);
          float side=exp(-1.31*dot(delta,delta)-3.2*height*height);
          response=gloss*polish*(.11*soft+.17*lacquer+.104*side);
        }
        reflected.directSpecular+=light.color*(response*(1.-.93*vOcclusion)*saturate(dot(n,light.direction)));
      }
    `).replace('#include <lights_fragment_end>',`
      #include <lights_fragment_end>
      if(bootHide()&&g_kind==FAB_LEATHER){
        reflectedLight.directSpecular/=1.+2.62*reflectedLight.directSpecular;
        reflectedLight.directSpecular*=1.-.81*vOcclusion;
        reflectedLight.indirectDiffuse*=1.-.8*smoothstep(.55,.96,vOcclusion);
        reflectedLight.indirectSpecular*=1.-.87*smoothstep(.55,.96,vOcclusion);
      }
    `)
  }
}
