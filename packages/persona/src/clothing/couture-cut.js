// Patterns in millimetres in the upright fitting frame. The y coordinates
// of the belt and head are registered to the fitted spine and cranium.
import {drapeShawl,longWrapLayout,shawlCourses} from './shawl.js'
import {veilProfile} from './veil-fit.js'
import {Vector3} from 'three'
import {sections} from './pattern-fit.js'
import {jacketBuilder} from './jacket-builder.js'
const {PI,sin,cos,abs,max,min}=Math
const tau=2*PI
const sat=t=>max(0,min(1,t))
function smooth(x){const t=sat(x);return t*t*(3-2*t)}
export function cutCouture(body,ref,item){
  const b=jacketBuilder(ref),bindings=[],{length,ease}=item.regions.whole.fit
  const unit=length/100,flare=1+ease/100
  let mode='torso'
  const sheets=[],occlusion=[],cords=[]
  // Record a physical grid and a continuous binding for the fine mesh.
  // Secondary trim and embroidery share the cloth's displacement field.
  function sheet(region,cols,rows,closed=false){
    const sheet={region,cols,rows,closed,start:bindings.length}
    sheets.push(sheet)
    return ()=>{sheet.end=bindings.length}
  }
  function point(name,p,u,v){
    const i=b.vertex(name,p,u,v)
    bindings[i]=mode
    return i
  }
  function panel(name,w,h,fn,width=1,height=.3){
    const s=sheets.at(-1)
    if(s?.start===bindings.length)Object.assign(s,{w,h})
    let last
    for(let j=0;j<=h;j++){
      const row=[]
      for(let i=0;i<=w;i++){
        const u=i/w,v=j/h
        row.push(point(name,fn(u,v),u*width,v*height))
        if(i&&j)b.quad(last[i-1],row[i-1],row[i],last[i])
      }
      last=row
    }
  }
  // Round thread, with a transported frame so that the highlights continue
  // over curved hems. UV distance follows the seam.
  function cord(fn,r=1.65,n=64,name='gold',sides=5){
    let last,normal,prev,dist=0
    for(let i=0;i<=n;i++){
      const t=i/n,p=new Vector3(...fn(t))
      const d=new Vector3(...fn(min(1,t+.0001))).sub(new Vector3(...fn(max(0,t-.0001)))).normalize()
      normal??=abs(d.z)>.9?new Vector3(0,1,0):new Vector3(0,0,1)
      normal.addScaledVector(d,-normal.dot(d)).normalize()
      const bin=new Vector3().crossVectors(d,normal),row=[]
      if(prev)dist+=prev.distanceTo(p)
      if(mode==='torso'||mode==='flared'&&sheets.at(-1)?.region==='pleat')cords.push({first:bindings.length,sides,radius:r*.001})
      for(let j=0;j<sides;j++){
        const a=tau*j/sides
        const q=p.clone().addScaledVector(normal,r*cos(a)).addScaledVector(bin,r*sin(a))
        row.push(point(name,q,dist*.001,j*r*.001))
      }
      if(i)for(let k=0;k<sides;k++){const m=(k+1)%sides;b.quad(last[k],last[m],row[m],row[k])}
      prev=p;last=row
    }
  }
  function sun(center,r,turn=0,beads=false){
    const at=(x,y,z=0)=>[center[0]+x*cos(turn)+z*sin(turn),center[1]+y,center[2]-x*sin(turn)+z*cos(turn)]
    function gem(x,y,z,w,h,name='jewel'){
      panel(name,w>5?36:8,w>5?18:5,(u,v)=>{
        const s=sin(PI*v)
        return at(x+w*s*cos(u*tau),y+h*cos(PI*v),z+w*.57*s*sin(u*tau))
      },.05,.03)
    }
    // A raised cabochon with a milgrain bezel. A turned stone sits
    // proud of its setting so the highlight moves with the camera.
    const oval=turn?1.066:mode==='flared'?.81:.9
    const rim=(a,d,z)=>at(r*d*cos(a),r*d*oval*sin(a),z)
    gem(0,0,4,r*.91,r*.91*oval)
    for(const [d,z,size] of [[.92,7,.067],[1.016,5,.049],[1.17,4,.061]]){
      cord(t=>rim(t*tau,d,z),r*size,52,'gold',6)
    }
    for(let i=0;i<32;i++){
      const a=tau*i/32
      gem(1.091*r*cos(a),1.091*r*oval*sin(a),5.92,r*.06,r*.06,'gold')
    }
    for(let i=0;i<24;i++){
      const a=i*PI/12
      const l=turn?(i%2?1.47:1.86):mode==='flared'?
        (i%2?1.65:i%3?2.16:2.82):(i%2?1.58:i%3?1.92:2.31)
      const p=(d,o,z)=>point('gold',rim(a+o,d,z),d*.001,o)
      const tip=p(l,0,2),a1=p(1.15,-.111,2),a2=p(1.15,.111,2),mid=p(1.41,0,6)
      b.tri(a1,tip,mid);b.tri(a2,mid,tip);b.tri(a1,mid,a2)
      if(i%2===0&&!turn){
        for(const sign of [-1,1])cord(t=>rim(a+sign*(.11-.11*t),1.2+t*(l-1.2),3.4+sin(PI*t)),.68,7)
        gem(l*r*cos(a),l*r*oval*sin(a),3,i%3?.84:1.2,i%3?.84:1.2,'gold')
      }
    }
    if(beads)for(const sign of [-1,0,1]){
      const end=r*(sign?5.38:6.86),x=sign*r*.65
      const line=t=>at(x*(1+.12*t),-r-t*(end-r),6+t*(turn?6:24))
      cord(line,.88,10)
      for(const t of [.1,.24,.32,.46,.51,.76,.85,1]){
        const size=t===1?3.95:t===.46?3.4:2.53
        gem(x*(1+.12*t),-r-t*(end-r),6+t*(turn?6:24),size,size*(t===1?2.2:1.35),t===1?'jewel':'gold')
      }
    }
  }
  function veil(){
    const {sample,shade,faceDye,brocade,end}=drapeShawl(veilProfile(body,ref),item.regions.veil.fit.height)
    const courses=shawlCourses,w=end*courses,h=64
    const layout=item.regions.veil.fit.longWrap?longWrapLayout(w,h):null
    mode='mantle'
    const finishShawl=sheet('scarf',end*2,h/2)
    const scarf=sheets.at(-1)
    // Free the hanging folds below the head. Fastenings and the two
    // passes framing the eyes remain bound to the head.
    // The front turn hangs under tension between the cheek and clasp.
    const mobility=(y,facing)=>smooth((1525-y)/187)*(1-.54*smooth((facing-.13)/.60))
    Object.assign(scarf,{w,h,wrap:{mobility,slope:.88,under:['train','chiffon']},dye:new Float32Array((w+1)*(h+1))})
    scarf.brocade=new Float32Array(scarf.dye.length)
    scarf.underturn=new Float32Array(scarf.dye.length)
    // One open rectangular net. Never join vertices at either temple.
    for(let j=0;j<=h;j++)for(let i=0;i<=w;i++){
      const t=i/courses,v=j/h
      const region=t>=25?(v<.625?'veil':'mantle'):t>=18?'mantle':
        t<2||t>=10?'wrap':v<.03125?'lining':'hood'
      const k=point(region,sample(t,v),layout?layout.u[i]:1.86*i/w,layout?layout.v[j]:.52*v)
      occlusion[k]=shade(t,v)
      scarf.dye[k-scarf.start]=faceDye(t,v)
      scarf.underturn[k-scarf.start]=1-smooth((t-17.62)/.98)
      scarf.brocade[k-scarf.start]=brocade(t,v)
      if(i&&j)b.quad(k-w-2,k-1,k,k-w-1)
    }
    // Start the gold facing beyond the tucked short end.
    const welt=bindings.length
    cord(u=>sample(1+u*(end-1),1),1.44,2*(w-courses), 'gold', 6)
    for(let i=welt;i<bindings.length;i++){
      const t=1+Math.floor((i-welt)/6)/(2*courses)
      occlusion[i]=smooth((t-34.03)/.39)*smooth((34.97-t)/.33)+
        .97*smooth((t-35.42)/.23)*smooth((36.35-t)/.27)+
        .56*smooth((t-15.87)/.62)*smooth((17.5-t)/.58)
    }
    cord(u=>sample(end,1-u),1.19,96,'gold',6)
    cord(u=>sample(24+u*(end-24),0),1.18,84,'veil')
    cord(u=>sample(2+u*8,0),1.1,76,'hood')
    for(const v of [.222,.247])cord(u=>sample(2.6+6.8*u,v),v<.23?1.22:.82,88)
    // Tonal bullion embroidery. The spine and the paired, tapered
    // leaves run parallel to the turned binding, on the visible face.
    const stitchStart=bindings.length
    const stitched=(t,v)=>{
      const p=sample(t,v)
      p[2]+=.78
      return p
    }
    for(const v of [.985,.976])cord(u=>stitched(31.68+2.21*u,v),.43,78)
    for(const center of [32.47,33.12,33.63]){
      for(const sign of [-1,1]){
        for(const edge of [-1,0,1]){
          cord(u=>stitched(center+sign*(.03+.21*u+edge*.047*sin(PI*u)),
            .972-.031*u+edge*.006*sin(PI*u)),.50,15)
          cord(u=>stitched(center+sign*(.13+.18*u+edge*.036*sin(PI*u)),
            .972-.026*u+edge*.004*sin(PI*u)),.46,14)
        }
        cord(u=>stitched(center+sign*.076*sin(PI*u),.961-.029*u),.55,20)
      }
    }
    for(let i=stitchStart;i<bindings.length;i++)occlusion[i]=.71
    finishShawl()
    mode='head'
    sun([76,1594,92],17.1,.79,true)
    cutTrain()
  }
  function cutTrain(){
    mode='train'
    // The silk falls from the nape. A continuous chiffon flounce
    // shares its seam and simulation particles along the sides and hem.
    // Gathers open out below the nape. Bias flounces carry extra length
    // on the outer edge, rolled through the depth of the cloth.
    const train=(u,v)=>{
      const side=2*u-1,a=abs(side),edge=smooth((a-.64)/.36)
      const release=1-Math.exp(-12*v)
      const s=side*(1.24-.24*side*side)
      const fold=sin(11*PI*u+sin(7*u)*v*2+.4)+.44*sin(17*PI*u-v*1.9)+.19*sin(24*PI*u+.8*v)
      // Denser curls where the binding is gathered under the shoulder,
      // opening into longer waves toward the free point.
      const left=(1-s)*.5
      const phase=tau*((5.03+.22*left-(1.27+.12*left)*v)*v-.05-.031*left-.55*(1-left))+(.58-.11*left)*sin(12*v+side)
      const scallop=phase+(.81+.57*left)*(1-edge)
      const curl=release*edge*(.42+.58*smooth((v-.03)/.20))
      const swing=smooth((v-.047)/.39)
      const open=smooth((v-.06)/.21)
      const billow=Math.exp(-(((v-.39)/.18)**2))
      const width=176+62*release+open*38+swing*64-smooth((v-.47)/.53)*69
      const breadth=176+(width-176)*flare
      const sweep=swing*(74+19*billow)+smooth((v-.63)/.3)*69
      const flounce=21+left*12+(24+18*left+9*sin(9*v))*cos(scallop)
      const early=Math.exp(-(((v-.079)/.068)**2))*left**2.5
      const pinch=(1-left)*Math.exp(-(((v-.15)/.107)**2))
      const x=breadth*s+curl*flounce*side-sweep+27*left*Math.exp(-(((v-.204)/.069)**2))-early*(27+112*release)-pinch*50-
        edge*left*(41*billow-52*smooth((v-.79)/.19))+(.7+4*v)*s*fold*(1-edge)
      const fall=(837-123*s+20*edge+22*sin(u*9+2))*unit
      const y=1343+14*edge+early*33+edge*(1-v)*(11+10*left)-fall*v+curl*6*sin(scallop)-v*8*fold
      const z=-98-33*release-92*swing+18*a*a+
        (3+13*release+12*open+14*v)*fold*(1-.83*edge)+curl*(42+21*left+(36+7*left)*sin(scallop))+4*edge*(1-open)*(1-left)-edge*pinch*46-early*21*edge
      return [x,y,z]
    }
    const w=108,h=144,border=14,drop=116
    const finishTrain=sheet('train',36,48)
    Object.assign(sheets.at(-1),{w,h,outward:[0,0,-1]})
    for(let j=0;j<=h;j++)for(let i=0;i<=w;i++){
      const u=i/w,v=j/h
      const silk=i>=border&&i<w-border&&j<drop
      const k=point(silk?'train':'chiffon',train(u,v),u*1.1,v*1.12)
      const trough=sin(11*PI*u+sin(7*u)*v*2+.4)+.44*sin(17*PI*u-v*1.9)
      occlusion[k]=max(0,trough)*(.23+.23*v)+.16*smooth((.2-v)/.2)
      if(i&&j)b.quad(k-w-2,k-1,k,k-w-1)
    }
    for(const s of [0,1]){
      cord(t=>train(s,t),1.98,144)
      cord(t=>train(s+(1-2*s)*border/w,t*drop/h),1.34,drop)
    }
    cord(t=>train((border+t*(w-2*border))/w,drop/h),1.32,w-2*border)
    cord(t=>train(t,1),1.89,108)
    finishTrain()
  }
  function tunic(){
    // Clip the body's triangles at the wrists and mid-thigh. Store both
    // indices and a weight for cut edges, including the posed skin normals.
    const p=ref.restPositions,cache=new Map(),tri=body.triangles
    const joint=name=>new Vector3().fromArray(ref.restJoints,3*body.jointNames.indexOf(name))
    const shoulder=abs(joint('upperarm_l').x-joint('upperarm_r').x)*.5
    const waist=joint('spine_03').y,scale=(joint('head').y-joint('pelvis').y)/.59
    const signed=[]
    for(let i=0;i<p.length;i+=3){
      const x=abs(p[i])*1000,y=p[i+1]*1000,z=p[i+2]*1000
      signed.push(min(y-780,1410-y,-.63*(x-400)+.79*(y-1016)-.55*(z-118)))
      if(x<185)signed[i/3]=min(y-780,1410-y)
    }
    function sample(i,j=i){
      if(i>j)return sample(j,i)
      const id=i*100000+j
      if(cache.has(id))return cache.get(id)
      const t=i===j?0:signed[i]>=0&&signed[j]>=0?.5:signed[i]/(signed[i]-signed[j])
      const a=new Vector3().fromArray(p,3*i).lerp(new Vector3().fromArray(p,3*j),t)
      // Use a thin seam allowance inside the armhole. The lower
      // bodice needs room for the gathers and elastic below it.
      const inset=smooth((a.y-waist-.147*scale)/(.046*scale))
        *smooth((abs(a.x)-.06*scale)/(.05*scale))
        *smooth((shoulder+.05*scale-abs(a.x))/(.042*scale))
      mode=[i,j,t,.0016-.00138*inset]
      // The fitted bodice and sleeves share the same skin binding.
      const region=a.y<1.05?'shorts':abs(a.x)<shoulder?'bodice':'jersey'
      const k=point(region,a,a.x+a.z*.35,a.y)
      if(region==='bodice'){
        const h=(a.y-waist)/scale
        // Small gathers fan out from the top edge of the cincher. Use
        // the same rest coordinate along both sides of every triangle.
        const x=a.x/scale,rise=h-.116
        const bias=x/(1+2.74*max(0,rise))+.0022*sin(69*x+28*rise)
        const gather=.72*sin(283*bias+.53*cos(91*bias))+.41*cos(148*bias+1.2)+.16*sin(398*bias)
        const weight=smooth((rise-.004)/.017)*smooth((.249-h)/.084)*smooth((a.z+.01)/.065)*
          smooth((shoulder+.013-abs(a.x))/.042)
        mode[3]+=.00135*smooth((.17-h)/.04)*smooth((h-.085)/.033)*smooth((abs(x)-.079)/.026)
        mode[3]+=.001*weight*(4.92+4.35*gather)
        occlusion[k]=min(.9,weight*(.44-.39*gather)+.54*smooth((abs(a.x)-.52*shoulder)/(.4*shoulder)))
      }
      cache.set(id,k);return k
    }
    // Refine edges in the gathered panel only. Both incident faces
    // reuse the same skin-bound midpoint, including the transition row.
    const middle=(a,b)=>{
      const [i,u]=bindings[a],[j,v]=bindings[b]
      if(i!==u||j!==v||b===a)return
      const x=.5*(p[3*i]+p[3*j]),y=.5*(p[3*i+1]+p[3*j+1]),z=.5*(p[3*i+2]+p[3*j+2])
      const h=(y-waist)/scale
      if(h>.103&&h<.26&&abs(x)<shoulder+.017&&z>0)return sample(i,j)
    }
    function stitched(a,c,d){
      const m=middle(a,c),n=middle(c,d),r=middle(d,a)
      if(m!==undefined&&n!==undefined&&r!==undefined){
        b.tri(a,m,r);b.tri(c,n,m);b.tri(d,r,n);b.tri(m,n,r)
      }else if(m!==undefined){
        b.tri(m,c,n??d)
        if(n!==undefined)b.tri(m,n,d)
        b.tri(m,d,r??a)
        if(r!==undefined)b.tri(m,r,a)
      }else if(n!==undefined){
        b.tri(n,a,c);b.tri(n,d,r??a)
        if(r!==undefined)b.tri(n,r,a)
      }else if(r!==undefined){
        b.tri(a,c,r);b.tri(c,d,r)
      }else b.tri(a,c,d)
    }
    for(let f=0;f<tri.length;f+=3){
      const poly=[]
      for(let n=0;n<3;n++){
        const i=tri[f+n],j=tri[f+(n+1)%3]
        if(signed[i]>=0)poly.push(sample(i))
        if((signed[i]>=0)!==(signed[j]>=0))poly.push(sample(i,j))
      }
      for(let k=2;k<poly.length;k++)stitched(poly[0],poly[k-1],poly[k])
    }
    // A high waist seam anchors both the peplum and the sash. Sample
    // the torso at each level so there is no cylindrical spacer.
    const waistline=sections(body,{...ref,positions:p},waist,.001*scale)
    const course=(a,y,extra=0)=>{
      const q=waistline.at(waist+(y-1071)*scale*.001,Math.asin(sin(a))/PI+.5,cos(a)<0?1:0)
      return [q.x*1000/scale+extra*sin(a),y,q.z*1000/scale+extra*cos(a)]
    }
    const seam=1116
    const rise=a=>2+3.5*cos(a*2)-5.5*cos(a)
    // The back of the overskirt is open in front, bias-cut and
    // gathered beneath the peplum. Each edge rolls outward as it falls.
    mode='flared'
    const hem=(a,v,layer=0)=>{
      const f=cos(a),x=sin(a)
      // Box pleats are narrow at the binding, opening into deep,
      // shaded valleys at the free edge. The sides are cut higher.
      const phase=8*a+.21*sin(3*a+.6)*v
      const fold=(cos(phase)-.26*cos(phase*2)-.16*sin(phase)+.12*cos(3*phase))*(2+9*v)
      const w=101+v*95*flare+7*sin(PI*v)+fold+layer
      const r=91+v*(85*flare+18*max(0,-f))+9*sin(PI*v)+fold+layer
      const drop=257+10*f-70*x*x+9*cos(8*a+.3)+4*sin(a*4)-layer*.36
      const y=seam+(rise(a)-1.55)*(1-v)**3-v*unit*drop
      const u=smooth(v*3.5)
      const root=course(a,y,1.6+layer*.26)
      return [root[0]*(1-u)+w*x*u,y,root[2]*(1-u)+(36-20*v+r*f)*u]
    }
    // Hang the cascade from the inside of the flared hem. It should
    // only meet the peplum along that turned seam.
    const flareAngle=u=>PI+(u-.5)*(2.39+1.37*smooth((u-.14)/.55))
    const overskirt=(u,v)=>{
      const a=flareAngle(u),x=sin(a),f=cos(a)
      const top=hem(a,.94,-25)
      // The two free edges turn outward with a different phase. The
      // longer side opens on the bias and leaves the gold facing visible.
      const bias=smooth((u-.31)/.54),arc=smooth((v-.12)/.75)
      const roll=PI*((4.27-.65*bias)*v+.12+.17*bias)+.9*f+.81*x
      const flutter=sin(16*a-2.5*v)+.31*sin(25*a+4*v)
      const fall=smooth(v/.54),fold=(9+1.5*bias)*flutter
      const d=fall*(fold+(22+13*bias)*sin(roll))
      const width=(221+v*18+(21+31*bias)*fall)*flare+d+v*16*bias
      const sweep=bias*(74*smooth((v-.163)/.356)+smooth((v-.52)/.48)*122)
      const z=37+(157+d)*f-(12+18*x*x)*v+fall*x*x*((30+12*bias)*cos(roll)+(5-2*bias)*flutter)
      const drop=453-39*f+10*x+8*cos(a*5)-48*bias-78*smooth((u-.78)/.22)
      const blend=smooth((v-.123)/.52)
      return [top[0]+blend*(width*x-v*v*2-top[0])-sweep,
        top[1]+v*(seam-unit*drop-top[1])+fall*(4*flutter+7*sin(roll)+6*bias*cos(10*v)),
        top[2]+blend*(z-top[2])+arc*bias*(-63+10*sin(8*v+.46))-x*x*(59-18*(1-bias))*sin(PI*v)-x*x*v*(8+16*bias)]
    }
    const oversheet=sheet('cascade',36,25)
    sheets.at(-1).suspended=true
    panel('cascade',108,75,overskirt,.89,.45)
    // The underside is shaded by the short skirt above it.
    const first=sheets.at(-1).start
    for(let j=0;j<=75;j++)for(let i=0;i<=108;i++){
      const a=flareAngle(i/108),v=j/75
      const roll=PI*((4.27-.65*smooth((i/108-.31)/.54))*v+.12+.17*smooth((i/108-.31)/.54))+.9*cos(a)+.81*sin(a)
      occlusion[first+j*109+i]=.53*(1-smooth(v*1.79))+.24*(1-sin(roll))*.5
    }
    for(const u of [0,1])cord(t=>overskirt(u,t),2.22,108)
    cord(t=>overskirt(t,1),1.92,140)
    oversheet()
    // The pleat is a continuous return between two gores. Both lips
    // share the simulation grid and matching edges at the waistband.
    const finish=sheet('pleat',120,18,true)
    const spread=v=>.732-.035*v
    const fan=(a,v)=>a+.081*v+.108*sin(2*a)*v**1.26
    function foldPoint(i,u,v){
      const a=fan(i*tau/8+(u-.5)*spread(v),v)
      const p=hem(a,v,4+v*9)
      const roll=sin(PI*u)*v
      const sweep=1.72*sin(8*PI*u-2.3*v)+.93*sin(13*PI*u+1.63*v)
      const ridge=roll*(9*sin(PI*3*u+.34*v)+6*cos(2*tau*u+v))+
        sin(PI*u)*smooth(v/.23)*(1.6-v)*sweep
      p[0]+=ridge*sin(a)
      p[2]+=ridge*cos(a)
      p[1]+=v**3*((i===0?2:16)*sin(PI*u)**1.41-5.6*(1-sin(PI*u))**3+4*sin(4*PI*u+.3*i)*sin(PI*u))
      return p
    }
    function inset(i,u,v){
      const a=fan(i*tau/8+spread(v)*.5+u*(tau/8-spread(v)),v)
      const valley=sin(PI*u)**.8
      const p=hem(a,v,4+9*v-valley*(.4+v*(5.2+4*cos(a)**4)))
      p[1]-=v**3*(5.6+valley*2)
      return p
    }
    const pattern=sheets.at(-1)
    const w=240,h=36
    Object.assign(pattern,{w,h})
    for(let j=0;j<=h;j++)for(let x=0;x<=w;x++){
      const n=x%30,i=Math.floor(x/30)%8,v=j/h
      const turn=n>=24,u=turn?(n-24)/6:n/24
      const p=turn?inset(i,u,v):foldPoint(i,u,v)
      const k=point(turn?'pleat':i?'gore':'facing',p,x/w*1.28,v*.29)
      const shade=turn?.49+.44*sin(u*PI):.72*max(0,cos(tau*u))**3+
        .3*max(0,sin(3*PI*u+.2))+.13*max(0,-sin(8*PI*u-2.3*v))
      occlusion[k]=shade*(.36+.64*v)+.22*(1-v)
      if(x&&j)b.quad(k-w-2,k-1,k,k-w-1)
    }
    for(let i=0;i<8;i++){
      const center=tau*i/8
      const cut=(u,v)=>foldPoint(i,u,v)
      cord(t=>cut(t,1),1.88,24)
      cord(t=>inset(i,t,1),1.4,6)
      // Scalloped laid thread and leaf embroidery are sewn into each gore.
      for(const side of [-1,1]){
        const stitch=(u,v)=>{
          const p=cut(.5+side*u,v)
          p[0]+=1.7*sin(center);p[2]+=1.7*cos(center)
          return p
        }
        cord(t=>stitch(.48*t,.99-.062*sin(PI*t)**2),.86,18)
        if(i!==0){
          for(const s of [-1,1]){
            cord(t=>stitch(.4-.17*sin(t*PI*.55)+s*.053*sin(t*PI),.958-.19*t),.81,17)
            cord(t=>stitch(.36+.08*t+s*.039*sin(t*PI),.91-.104*t),.71,14)
          }
        }
      }
      // The binding runs along the standing lip of each pleat. The
      // return is plain silk and falls into shadow behind this edge.
      const standing=i===0?[0,1]:i===4?[]:[i<4?1:0]
      for(const side of standing)cord(v=>{
        const p=cut(side,v),a=fan(i*tau/8+(side-.5)*spread(v),v)
        const thickness=1.86+2.91*(1-smooth(v/.21))
        p[0]+=thickness*sin(a);p[2]+=thickness*cos(a)
        return p
      },2.16,56,'gold',7)
    }
    const ornament=foldPoint(0,.5,.695)
    ornament[2]+=5.5
    sun(ornament,20)
    // The long points and the side stars follow the grain, even where
    // the panel changes angle on its way down from the waist.
    const onGore=(i,u,v,gap=2.6)=>{
      const p=foldPoint(i,u,v),a=fan(i*tau/8+(u-.5)*spread(v),v)
      p[0]+=gap*sin(a);p[2]+=gap*cos(a)
      return p
    }
    for(let i=0;i<16;i++){
      const a=i*tau/16,span=i%2?.143:i%4?.202:.244
      cord(t=>{
        const r=.086+t*(span-.086)
        return onGore(0,.5+1.69*r*sin(a),.695-r*cos(a),3.4)
      },i%2?.64:.99,14)
    }
    for(const side of [-1,1]){
      const i=side<0?7:1
      const stitch=(u,v)=>onGore(i,.5+side*(u-.144),v+.624,2.6)
      for(const s of [-1,1])for(const h of [-1,1]){
        for(const r of [1,.72])cord(t=>stitch(.141*r*s*t*t,.142*r*h*(1-t)**2),r===1?1.23:.67,14)
        cord(t=>stitch(.024*s*sin(PI*t),.056*h*t),.89,9)
      }
      for(const sign of [-1,1])cord(t=>stitch(.032*sin(PI*t)*sign,.018-.039*t),.84,9)
    }
    finish()
    mode='torso'
    const belt=(u,v,extra=0)=>{
      const a=u*tau,y=seam+70*(1-v)+rise(a)-1.7*sin(a)**4*(1-v)
      const side=sin(a)**4
      return course(a,y,1.5+3.7*(1-v)**4+3.85*v**6+extra-1.15*side*(1-v)**4)
    }
    const twill=bindings.length
    panel('belt',120,20,belt,.7,.073)
    for(let i=twill;i<bindings.length;i++){
      const side=abs(sin(b.uv[2*i]*tau/.7))
      const v=b.uv[2*i+1]/.073
      occlusion[i]=.72*smooth((side-.36)/.61)+.21*sin(PI*v)**2
    }
    const braid=bindings.length
    for(const v of [0,.5,1])cord(t=>belt(t,v,2.35),v===.5?1.45:1.79,160,'gold',8)
    for(const v of [.056,.94])cord(t=>belt(t,v,1.9),.7,160,'gold',6)
    for(let i=braid;i<bindings.length;i++){
      occlusion[i]=.73*smooth((abs(b.positions[3*i])-62)/56)
    }
    const clasp=belt(0,.49,7)
    sun(clasp,18.9,0,true)
    // Pairs of looped, beaded fasteners straddle the sunstone.
    for(const side of [-1,1])for(const v of [.11,.5,.89]){
      const [x,y,z]=belt(.077*side,v,4)
      panel('gold',14,8,(u,h)=>[x+5*cos(tau*u)*sin(h*PI),y+5*cos(h*PI),z+5*sin(tau*u)*sin(h*PI)],.025,.01)
      for(const sign of [-1,1])cord(t=>belt(side*(.076-.05*t),v+sign*.055*sin(PI*t),3+2*sin(PI*t)),1.12,18)
    }
    for(const sign of [-1,1]){
      mode=sign===1?'arm_l':'arm_r'
      for(const v of [0,.032,.985,1])cord(t=>sleeve(t*tau,v),1.4,56)
      function sleeve(a,t){
        const r=35-11*t+6*sin(t*PI)
        return [r*sin(a),t*220,r*cos(a)]
      }
      const vine=(a,t)=>sleeve(a*sign,t)
      for(const s of [-1,1]){
        cord(t=>vine(-1.27+2.45*t+.07*s,.04+.91*t),1.29,58)
        cord(t=>vine(-.92+.84*t+s*.24*sin(PI*t),.08+.26*t),1.03,30)
        cord(t=>vine(.87-t+s*.32*sin(PI*t),.96-.30*t),1.12,30)
        cord(t=>vine(s*(.34*smooth(t)+.38*sin(t*PI)),.95-.095*sin(t*PI)),1.2,32)
        cord(t=>vine(-.68+.58*sin(PI*t)+s*.15*t,.94-.18*t),.88,26)
      }
    }
  }
  if(item.type==='sunveil')veil()
  else tunic()
  return {...b.finish(),bindings,sheets,cords,occlusion:Float32Array.from(bindings,(_,i)=>occlusion[i]||0)}
}

