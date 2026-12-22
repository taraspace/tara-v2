import {min,max,abs,sin,cos,PI,tau,sqrt,smooth,mix,clamp,vec,grid,draw,finish,release,textile,mode,colors,tint} from './core.js'

const around=128,width=around+1,high=87
const directions=72,levels=96
const sx=Float64Array.from({length:directions},(_,i)=>sin(tau*i/directions))
const sz=Float64Array.from({length:directions},(_,i)=>cos(tau*i/directions))
const focal=Float64Array.from({length:directions/2-1},(_,i)=>1/cos(tau*(i+1-directions/4)/directions))
const center=(p,ids)=>{
  const c=vec()
  for(const i of ids){c.x+=p[i];c.y+=p[i+1];c.z+=p[i+2]}
  return c.multiplyScalar(1/ids.length)
}
function fitting(body){
  const a=body.anchor,left=[],right=[],crown=[],neck=[],chin=[],forehead=[],skin=[]
  for(let i=0;i<a.length;i+=3){
    const x=a[i],y=a[i+1],z=a[i+2]
    if(y<1.318||abs(x)>.19)continue
    skin.push(i)
    if(y>1.71)crown.push(i)
    if(y>1.482&&y<1.509&&abs(x)<.07&&z<.05)neck.push(i)
    if(abs(x)>.075&&y>1.54&&y<1.615)(x<0?left:right).push(i)
    if(y>1.637&&y<1.646&&abs(x)<.009&&z>.09)forehead.push(i)
    if(y>1.46&&y<1.54&&abs(x)<.016&&z>.087)chin.push(i)
  }
  const support=new Float64Array(directions*levels)
  const radial=new Float64Array(support.length),raw=new Float64Array(support.length)
  function update(m,coat){
    const p=m.positions
    const x=center(p,right).sub(center(p,left)).normalize()
    const top=center(p,crown),anchor=center(p,neck)
    const z=vec().crossVectors(x,top.clone().sub(anchor)).normalize()
    const y=vec().crossVectors(z,x).normalize()
    const origin=top.clone().lerp(anchor,.51)
    const foreheadY=center(p,forehead).sub(origin).dot(y)
    const vert=i=>(p[i]-origin.x)*y.x+(p[i+1]-origin.y)*y.y+(p[i+2]-origin.z)*y.z
    let topY=-1,chinY=1
    for(const i of crown)topY=max(topY,vert(i))
    for(const i of chin)chinY=min(chinY,vert(i))
    const scale=(topY-chinY)/.232
    const lo=chinY-.152*scale,dy=(topY-lo)/(levels-1)
    const shoulder=Array.from({length:around},()=>[])
    support.fill(0)
    function record(p,i,outer=false){
      const a=p[i]-origin.x,b=p[i+1]-origin.y,c=p[i+2]-origin.z
      const h=a*y.x+b*y.y+c*y.z
      if(h<lo-.014||h>topY+.005)return
      const dx=a*x.x+b*x.y+c*x.z,dz=a*z.x+b*z.y+c*z.z
      if(h<chinY+(outer?.032:-.008)*scale&&h>lo&&dx*dx+dz*dz>.0026&&dx*dx+dz*dz<.045){
        const ray=Math.round(around*Math.atan2(dx,dz)/tau)+around
        const point=[dx,dz,h]
        for(let j=-5;j<=5;j++)shoulder[(ray+j)%around].push(point)
      }
      if(abs(dx)>.165*scale||abs(dz)>.205*scale)return
      if(h>chinY-.018*scale&&(outer||abs(dx)>.109*scale))return
      if(abs(dx)>.133*scale||outer&&abs(dx)>.116*scale) return
      const j=min(levels-1,max(0,Math.round((h-lo)/dy))),start=j*directions
      for(let k=0;k<directions;k++)support[start+k]=max(support[start+k],dx*sx[k]+dz*sz[k])
    }
    for(const i of skin)record(p,i)
    if(coat)for(let i=0;i<coat.length;i+=3)record(coat,i,true)
    // The convex head/neck envelope includes the ears. Fabric passes over
    // small facial and neck depressions instead of sinking into them.
    for(let j=0;j<levels;j++)for(let k=0;k<directions;k++){
      let d=0
      for(let h=max(0,j-3);h<=min(levels-1,j+3);h++)
        d=max(d,support[h*directions+k]-.00125*abs(h-j)*scale)
      raw[j*directions+k]=max(.023*scale,d)
    }
    for(let j=0;j<levels;j++)for(let k=0;k<directions;k++){
      let d=.25
      for(let l=0;l<focal.length;l++){
        const ray=(k+l+1+3*directions/4)%directions
        d=min(d,raw[j*directions+ray]*focal[l])
      }
      radial[j*directions+k]=d
    }
    // Let the material hang gently across the ears and under the jaw. A
    // shallow diagonal fall bridges the gap to the shoulder without a ledge.
    for(let j=levels-2;j>=0;j--)for(let k=0;k<directions;k++){
      const i=j*directions+k,h=lo+j*dy
      const fall=.21+.76*smooth(chinY+.004,chinY+.087,h)*smooth(.14,.87,sz[k])
      radial[i]=max(radial[i],radial[i+directions]-dy*fall)
    }
    for(let j=1;j<levels;j++)for(let k=0;k<directions;k++){
      const i=j*directions+k
      radial[i]=max(radial[i],radial[i-directions]-dy*.84)
    }
    for(let pass=0;pass<11;pass++){
      for(let j=0;j<levels;j++)for(let k=0;k<directions;k++){
        const i=j*directions+k,left=k?i-1:i+directions-1,right=k===directions-1?i-directions+1:i+1
        const down=max(0,j-1)*directions+k,up=min(levels-1,j+1)*directions+k
        raw[i]=max(radial[i]-.0006,radial[i]*.34+(radial[left]+radial[right])*.135+(radial[up]+radial[down])*.195)
      }
      radial.set(raw)
    }
    function radius(h,a){
      const row=max(0,min(levels-1.001,(h-lo)/dy)),j=row|0,v=row-j
      const col=(a/tau+2)*directions%directions,i=col|0,u=col-i
      const l=j*directions+i,r=i===directions-1?l-directions+1:l+1
      return mix(mix(radial[l],radial[r],u),mix(radial[l+directions],radial[r+directions],u),v)
    }
    function height(i,dx,dz){
      const sample=shoulder[i%around]
      let y=lo
      for(let j=0;j<sample.length;j++){
        const x=sample[j][0]-dx,z=sample[j][1]-dz
        y=max(y,sample[j][2]-19*(x*x+z*z)/scale)
      }
      return y
    }
    return {origin,x,y,z,scale,topY,chinY,foreheadY,radius,height}
  }
  return update
}

export function createWrap(body){
  const fit=fitting(body)
  const geometry=grid(width,high)
  const mat=textile('Silk crepe',14,9,true)
  mat.roughness=.655
  mat.sheen=.29
  const mesh=draw('Draped headscarf',geometry,mat)
  const {position,uv,color,skinIndex,skinWeight}=geometry.attributes
  const bones=['head','neck_02','neck_01','spine_05'].map(n=>body.jointNames.indexOf(n))
  const closed=new Uint8Array(high)
  const arms=['l','r'].map(s=>['upperarm_','lowerarm_'].map(prefix=>3*body.jointNames.indexOf(prefix+s)+1))
  function update(m,look,limit,coat){
    const {origin,x,y,z,scale,topY,chinY,foreheadY,radius,height}=fit(m,coat)
    const {base,trim}=colors(look,'head')
    mode(mat,look.shade)
    const crown=topY+.013*scale,baseY=chinY-.012*scale
    const brow=foreheadY+.011*scale
    const lift=arms.map(([a,b])=>smooth(-.191,.165,(m.joints[b]-m.joints[a])/scale))
    const tilt=(m.joints[arms[0][0]]-m.joints[arms[1][0]])/scale
    // High trapezius or a raised jacket collar gathers the drape toward
    // the jaw. Use the fitted collar height across the whole width of the hem.
    const carry=new Float64Array(around)
    for(let i=0;i<around;i++){
      const side=sin(tau*i/around),front=cos(tau*i/around)
      const across=scale*(.112+.036*side*side+.015*max(0,front))
      const inner=.097*scale
      const peak=max(height(i,across*side,across*front),height(i,inner*side,inner*front))
      carry[i]=max(0,(peak-baseY)/scale+.021)*smooth(.89,.41,front)
    }
    for(let j=0;j<high;j++){
      const t=j/60,low=clamp((j-60)/26)
      const h0=j<60?crown-(crown-baseY)*Math.pow(t,1.35):baseY
      const delta=clamp((brow-h0)/(brow-baseY))
      const aperture=delta<.5?.82*sqrt(max(0,1-(2*delta-1)**2)):.82*smooth(1,.5,delta)
      closed[j]=aperture<.0001
      for(let i=0;i<width;i++){
        const k=j*width+i,u=i/around,angle=aperture+(tau-2*aperture)*u
        const side=sin(angle),front=cos(angle)
        const end=.011+.107*smooth(0,1,front)+.022*smooth(0,-.92,front)+.001*side
        const rise=mix(lift[1],lift[0],smooth(-.6,.6,side))
        const liftSide=abs(side)
        const q=angle/tau*around,knot=Math.floor(q)%around
        const collar=mix(carry[knot],carry[(knot+1)%around],q%1)
        const rollup=max(collar,(.006+.077*rise+1.09*max(0,tilt*side))*smooth(.21,.74,liftSide))*smooth(.38,1,t)
        let h=h0+scale*(rollup-low*end)
        const d=(crown-h)/scale
        const fall=smooth(.074,.20,d)
        const seam=min(u,1-u)
        const edge=smooth(.084,.004,seam)*smooth(.015,.57,aperture)
        const roll=cos(8*angle+30*d+1.2*sin(3*angle))
        const spiral=sin(128*d+5.9*side+2.8*front+1.3*cos(3*angle))
        const fluting=(.0032*roll+.0015*sin(12*angle-9*d))*fall
        const folds=.0029*spiral*(.44+.55*fall)+.0012*cos(206*d+8*side)
        const lip=.0022*smooth(.021,.009,seam)+.0014*smooth(.049,.024,seam)
        const cloth=mix(.0105+.004*fall+fluting+folds,.0058,smooth(.35,1,low))
        const local=mix(cloth,.0028+lip,edge)
        let r=radius(min(h,topY-.009*scale),angle)+scale*local
        r-=scale*smooth(.16,.234,d)*(.002+.004*rise)*smooth(.36,.83,abs(side))
        if(d<.026)r*=sqrt(max(.000007,1-(1-d/.026)**2))
        r+=scale*(.0028*sin(190*d+3*front+side)*sin(PI*low))
        const tuck=(h-brow)/scale-.015-.016*side-.009*sin(2*angle-.36)
        const ridge=smooth(.009,.002,abs(tuck))
        const lipShadow=smooth(.006,.001,abs(tuck+.009))
        r+=scale*(.0034*ridge-.0014*lipShadow)
        if(low>0){
          // The lower fold widens as it drops onto the actual shoulder and
          // collar. An arm lifted overhead gathers that side toward the jaw.
          const gather=smooth(.002,.014,collar)
          const drop=smooth(.16,.018,rise)*mix(smooth(.858,.39,front),smooth(.95,.72,front),gather)
          const shoulderR=scale*(.112+.036*side*side+.015*max(0,front))
          const start=baseY+scale*rollup
          const edgeR=radius(start,angle)+scale*(.0143+.0032*cos(8*angle+6.25))
          const eased=mix(edgeR,shoulderR,.83*low+.17*low*low)
          const pinned=height(i,shoulderR*side,shoulderR*front)+(.005+.005*gather)*scale
          const target=max(start-.101*scale,min(start-.017*scale,pinned))
          h=mix(h,mix(start,target,low*(.62+.38*low)),drop)
          r=mix(r,eased,drop)
        }
        const dx=r*side,dz=r*front
        position.setXYZ(k,origin.x+x.x*dx+y.x*h+z.x*dz,origin.y+x.y*dx+y.y*h+z.y*dz,origin.z+x.z*dx+y.z*h+z.z*dz)
        const bind=.31*edge*smooth(.012,.007,seam)+.18*edge*smooth(.008,.001,abs(seam-.026))
        const border=j===81?.13:j===83?.52:j===84?.76:j===86?.28:0
        tint(color,k,base,trim,bind+border,(.94+.095*roll*fall+.087*spiral+.14*ridge-.3*lipShadow)*(j===86?.61:1))
        uv.setXY(k,u,1-j/(high-1))
        const neck=smooth(.136,.258,d),shoulder=smooth(.018,.094,low*end)
        skinIndex.setXYZW(k,...bones)
        skinWeight.setXYZW(k,1-neck,neck*(1-shoulder)*.7,neck*(.3+.24*shoulder),neck*.46*shoulder)
      }
    }
    finish(geometry)
    const n=geometry.attributes.normal,q=vec()
    for(let j=0;j<high;j++)if(closed[j]){
      const a=j*width,b=a+around
      q.set(n.getX(a)+n.getX(b),n.getY(a)+n.getY(b),n.getZ(a)+n.getZ(b)).normalize()
      n.setXYZ(a,q.x,q.y,q.z);n.setXYZ(b,q.x,q.y,q.z)
    }
    return mesh
  }
  return {update,dispose(){release(mesh)}}
}
