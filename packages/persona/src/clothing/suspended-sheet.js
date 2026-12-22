// A panel hanging from one sewn edge. Integrate in world space. The
// moving support only supplies positions along the seam and a tangent at
// the seam. Everything past it is held up by the other threads or contact.
import {clothBending} from './cloth-bending.js'
import {foldContact} from './fold-contact.js'
import {supportField} from './support-field.js'
import {layerTree} from './cloth-contact.js'

const {min,max,sqrt,hypot,exp,ceil}=Math
export function suspendedSheet(cut,s,grid){
  const {start,end,cols,rows}=s
  const {corners,weights,sources,links,types,trim,uvTrim,border}=grid
  const stride=cols+1,n=sources.length
  const buffer=()=>new Float32Array(n*3)
  const p=buffer(),prev=buffer(),base=buffer(),target=buffer(),delta=buffer()
  // Filter the simulation net before transferring movement. The same
  // weights are used at the fabric edge and its piping.
  const smooth=buffer()
  function filter(input,output,axis){
    for(let j=0;j<=rows;j++)for(let i=0;i<=cols;i++){
      const a=3*(j*stride+i),d=axis===0?3:stride*3
      const edge=axis===0?(i===0||i===cols):(j===0||j===rows)
      for(let k=a;k<a+3;k++){
        output[k]=edge||!j?input[k]:.52*input[k]+.24*(input[k-d]+input[k+d])
      }
    }
  }
  const lengths=new Float32Array(types.length)
  let ready=false,oldStep=0,awake=false,quiet=0,speed=0,held=0,loaded=false
  const moving=i=>i>=3*stride
  const owns=i=>i>=start&&i<end

  // The edge links stop local stretch. Longer tension-only links carry
  // load up a long drop without a very stiff return to the posed mesh.
  const shape=clothBending(cut.positions,sources,stride)
  const separate=foldContact(cut.positions,sources,stride)
  const support=s.outward&&supportField(s.outward)
  // Bending along the weft acts over more than one coarse triangle.
  // Use compliant chord constraints across local arcs of the fabric.
  // They rotate freely with the cloth and retain a pressed wave.
  const arcs=[]
  for(let y=1;y<=rows;y++)for(let x=3;x<stride;x++)for(let span=3;span<=x&&span<stride*.46;span*=2){
    const i=stride*y+x
    const a=sources[i],b=sources[i-span],q=cut.positions
    arcs.push(3*i,3*(i-span),.001*hypot(q[a]-q[b],q[a+1]-q[b+1],q[a+2]-q[b+2]),3/span)
  }
  for(let x=0;x<stride;x++)for(let y=3;y<=rows;y++)for(let span=3;span<=y&&span<=6;span*=2){
    const i=stride*y+x
    const a=sources[i],b=sources[i-span*stride],q=cut.positions
    arcs.push(3*i,3*(i-span*stride),.001*hypot(q[a]-q[b],q[a+1]-q[b+1],q[a+2]-q[b+2]),2/span)
  }
  const spans=[]
  for(let x=0;x<stride;x++)for(let y=2;y<=rows;y++){
    for(let span=4;span<=y;span*=2){
      const i=stride*y+x
      const a=sources[i],b=sources[i-span*stride],q=cut.positions
      spans.push(3*i,3*(i-span*stride),.001*hypot(q[a]-q[b],q[a+1]-q[b+1],q[a+2]-q[b+2]))
    }
  }
  function project(i,j,d,strength,taut=false){
    const x=p[i]-p[j],y=p[i+1]-p[j+1],z=p[i+2]-p[j+2]
    const l2=x*x+y*y+z*z
    if(l2<1e-13||taut&&l2<=d*d)return
    const a=+moving(i),b=+moving(j)
    if(!(a+b))return
    const amt=(1-d/sqrt(l2))*strength/(a+b)
    p[i]-=x*amt*a;p[i+1]-=y*amt*a;p[i+2]-=z*amt*a
    p[j]+=x*amt*b;p[j+1]+=y*amt*b;p[j+2]+=z*amt*b
  }

  // Grab a patch of fabric, not one vertex. Spread the impulse on the
  // material grid: a fold across the gap must not stick to the fingers.
  const grips=new Map()
  function grip(index){
    if(grips.has(index))return grips.get(index)
    const k=(index-start)*4
    const u=(corners[k]/3)%stride+weights[k+1]+weights[k+3]
    const v=Math.floor(corners[k]/3/stride)+weights[k+2]+weights[k+3]
    // Resolve a finger contact over at least the local interpolation
    // stencil. A biquadratic falloff gives a smooth release around it.
    const spanX=max(2.5,cols*.16),spanY=max(2.5,rows*.18)
    const patch=[]
    for(let y=max(1,ceil(v-spanY));y<=min(v+spanY,rows);y++){
      for(let x=max(0,ceil(u-spanX));x<=min(u+spanX,cols);x++){
        const r2=((x-u)/spanX)**2+((y-v)/spanY)**2
        if(r2<1)patch.push((y*stride+x)*3,(1-r2)**2)
      }
    }
    grips.set(index,patch)
    return patch
  }
  function handle(index,goal,rate,maxStep){
    const k=(index-start)*4,patch=grip(index)
    let x=goal[0]-detail(index,0),y=goal[1]-detail(index,1),z=goal[2]-detail(index,2)
    for(let m=k;m<k+4;m++){
      const a=corners[m],w=weights[m]
      x-=w*(p[a]-.5*target[a]);y-=w*(p[a+1]-.5*target[a+1]);z-=w*(p[a+2]-.5*target[a+2])
    }
    const factor=min(rate,maxStep/max(.00001,hypot(x,y,z)))
    for(let j=0;j<patch.length;j+=2){
      const a=patch[j],f=patch[j+1]*factor
      p[a]+=f*x;p[a+1]+=f*y;p[a+2]+=f*z
    }
  }
  let posed
  // A corrugation smaller than a simulation cell must relax as its
  // supporting cell folds. Preserve half of that residual, and the full
  // cross-section of the thread. A trim sample uses the cloth directly
  // underneath it, so the metal never flattens into the fabric.
  function detail(i,c){
    const k=i*3+c
    if(i<border)return .5*posed[k]
    const j=(i-border)*3
    return posed[k]-.5*(posed[3*trim[j]+c]*uvTrim[j]+
      posed[3*trim[j+1]+c]*uvTrim[j+1]+posed[3*trim[j+2]+c]*uvTrim[j+2])
  }
  function collide(tree,gap,friction,open){
    for(let i=stride*3;i<p.length;i+=3){
      if(!tree.closest(p[i],p[i+1],p[i+2],.034,null))continue
      const {dx,dy,dz,nx,ny,nz}=tree
      const d=dx*nx+dy*ny+dz*nz
      if(d>=gap)continue
      if(open&&dx*dx+dy*dy+dz*dz-d*d>gap*gap)continue
      const x=p[i]-prev[i],y=p[i+1]-prev[i+1],z=p[i+2]-prev[i+2]
      const vn=x*nx+y*ny+z*nz
      const normal=gap-d
      p[i]+=nx*normal;p[i+1]+=ny*normal;p[i+2]+=nz*normal
      const f=max(0,1-friction*normal/max(.00001,sqrt(max(0,x*x+y*y+z*z-vn*vn))))
      prev[i]=p[i]-(x-nx*vn)*f
      prev[i+1]=p[i+1]-(y-ny*vn)*f
      prev[i+2]=p[i+2]-(z-nz*vn)*f
    }
  }
  function solve(out,physical,dt,body,scale,spine,controls={}){
    const {layers=[],pins,drag}=controls
    posed=out
    const {warp,weft,bend,weight,shear,damping,thickness}=physical
    for(let i=0;i<n;i++)for(let c=0;c<3;c++)target[3*i+c]=out[sources[i]+c]
    // A seek can be many frames long even when the animation player
    // supplies a clamped timestep. Never accelerate cloth across a cut.
    let travel=0
    for(let j=0;j<3*stride;j++)travel=max(travel,Math.abs(target[j]-base[j]))
    const reset=!ready||!(dt>0&&dt<=.15)||travel>.15*scale
    if(!ready){
      for(let e=0;e<types.length;e++){
        const a=sources[links[e*2]/3],b=sources[links[e*2+1]/3],q=cut.positions
        lengths[e]=.001*hypot(q[a]-q[b],q[a+1]-q[b+1],q[a+2]-q[b+2])
      }
      ready=true
    }
    if(reset){
      p.set(target);prev.set(p);base.set(target)
      awake=loaded=false;speed=quiet=held=0
    }
    const surfaces=[]
    if(support)support.fit(spine,body,layers,.001*thickness)
    else for(const layer of layers)if(layer.outward&&layer.indices?.length){
      const tree=layerTree(layer)
      tree.refit()
      surfaces.push(tree)
    }
    const steps=reset?98:ceil(dt*90),h=reset?1/90:dt/steps
    const dragFactor=exp(-h*(reset?8:1.1+.059*damping+1.4*sqrt(92/weight)))
    const rigidity=[.63+warp*.0037,.62+weft*.0038,.34+.005*shear,.32+.004*bend]
    const bendRate=min(.32,.011*bend*sqrt(92/weight))
    const patchRate=min(.54,.14+.0225*bend)
    const turn=.000035*(1+bend)**1.65
    const friction=(physical.friction??20)/100
    const grab=drag&&owns(drag.i)
    const fixed=pins?.size?[...pins].filter(([i])=>owns(i)):[]
    const changed=held!==fixed.length||!reset&&travel>.00012
    held=fixed.length
    if(grab||changed){awake=true;quiet=0}
    // Stretched and rapidly folding panels need more iterations. Use
    // hysteresis to avoid switching resolution every other step.
    loaded=!!grab||held>0||speed>(loaded?.065:.21)
    const crossings=!!grab||speed>.15
    delta.set(p)
    for(let step=1;step<=steps;step++){
      const t=step/steps
      const v=dragFactor*(oldStep&&!reset?min(2,h/oldStep):1)
      oldStep=h
      for(let i=0;i<p.length;i+=3){
        if(!moving(i)){
          for(let c=i;c<i+3;c++)p[c]=base[c]+t*(target[c]-base[c])
          continue
        }
        const x=p[i],y=p[i+1],z=p[i+2]
        const vx=(x-prev[i])*v,vy=(y-prev[i+1])*v,vz=(z-prev[i+2])*v
        const limit=min(1,5*h/sqrt(vx*vx+vy*vy+vz*vz+1e-15))
        p[i]+=vx*limit;p[i+1]+=vy*limit-9.81*h*h;p[i+2]+=vz*limit
        prev[i]=x;prev[i+1]=y;prev[i+2]=z
      }
      // The hem of a stiff swatch leaves the fastening at a shallower
      // angle. Only the first row adjacent to the binding feels this.
      for(let j=stride*3;j<stride*6;j++)p[j]+=turn*(target[j]-p[j])
      for(let iter=0;iter<(loaded?6:3);iter++){
        if(grab)handle(drag.i,drag.t,.84,h*1.05)
        const reversed=(step+iter)&1
        for(let k=0;k<types.length;k++){
          const e=reversed?types.length-k-1:k
          project(links[2*e],links[2*e+1],lengths[e]*scale,rigidity[types[e]])
        }
        for(let k=0;k<spans.length;k+=3)project(spans[k],spans[k+1],spans[k+2]*scale,.65,true)
        for(let k=0;k<arcs.length;k+=4)project(arcs[k],arcs[k+1],arcs[k+2]*scale,bendRate*arcs[k+3])

        for(const [i,t] of fixed)handle(i,t,1,h*1.42)
        if(iter===2||iter===5)shape(p,scale,patchRate)
      }
      if(physical.selfCollision)separate(p,prev,scale,thickness,crossings)
      if(support)support.resolve(p,prev,stride*3,friction)
      else if(!reset||step%4===0||step===steps){
        collide(body,.006+.001*thickness,friction,false)
        for(const tree of surfaces)collide(tree,.012+.001*thickness,friction,true)
      }
      for(let j=1;j<p.length;j+=3)p[j]=max(.002,p[j])
    }
    base.set(target)
    if(reset)prev.set(p)
    else{
      // Estimate speed from the swept displacement, before overwriting
      // delta. Contact friction may have changed the Verlet history.
      let energy=0,peak=0
      for(let i=3*stride;i<p.length;i+=3){
        const v2=(p[i]-delta[i])**2+(p[i+1]-delta[i+1])**2+(p[i+2]-delta[i+2])**2
        energy+=v2;peak=max(peak,v2)
      }
      speed=sqrt(energy/(n-stride))/dt
      if(awake){
        quiet=grab||changed||speed>.01||peak>(.075*dt)**2?0:quiet+dt
        if(quiet>.15)awake=false
      }
    }
    for(let i=0;i<p.length;i++)delta[i]=p[i]-.5*target[i]
    filter(delta,smooth,0)
    filter(smooth,delta,1)
    // Evaluate bindings before writing the grid vertices they refer to.
    for(let i=end-1,k=(i-start)*4;i>start+s.w;i--,k-=4)for(let c=0;c<3;c++){
      out[i*3+c]=detail(i,c)+delta[corners[k]+c]*weights[k]+delta[corners[k+1]+c]*weights[k+1]
        +delta[corners[k+2]+c]*weights[k+2]+delta[corners[k+3]+c]*weights[k+3]
    }
  }
  return Object.assign(solve,{owns,active:()=>awake,reset:()=>{ready=awake=false;grips.clear()}})
}
