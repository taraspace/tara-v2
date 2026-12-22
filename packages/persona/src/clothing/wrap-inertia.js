// The wrapped layers are in frictional contact. Give nearby folds a shared
// displacement field, just as in the gravity solve. Unlike a radial slide,
// these degrees of freedom allow a loose edge to swing in all three axes.
// Positions are measured from the moving, gravity-loaded equilibrium.
const {min,max,hypot,exp,sqrt,floor,ceil}=Math
const pitch=.033,offsets=[1,4096,4096*4096]
export function wrapInertia(cut,s){
  const {start,end,wrap}=s,points=cut.positions
  const cells=new Map(),representative=[],distance=[],connections=[]
  const influence=new Float32Array(end-start)
  const indices=new Uint32Array(8*influence.length),weights=new Float32Array(indices.length)
  // Bind in material space so a cell never switches folds during a pull.
  for(let i=start;i<end;i++){
    const k=i*3,x=points[k],y=points[k+1],z=points[k+2]
    const free=wrap.mobility(y,z/max(.01,hypot(x,z)))
    if(!free)continue
    influence[i-start]=min(1,3*free)
    const X=x*.001/pitch,Y=y*.001/pitch,Z=z*.001/pitch
    const a=floor(X),b=floor(Y),c=floor(Z)
    for(let m=0;m<8;m++){
      const u=a+(m&1),v=b+((m>>1)&1),w=c+(m>>2)
      const key=u+v*offsets[1]+w*offsets[2]
      let j=cells.get(key)
      if(j===undefined){
        j=cells.size;cells.set(key,j)
        distance.push(Infinity);representative.push(k)
      }
      const dx=Math.abs(X-u),dy=Math.abs(Y-v),dz=Math.abs(Z-w)
      const r=dx*dx+dy*dy+dz*dz
      if(r<distance[j]){representative[j]=k;distance[j]=r}
      const l=(i-start)*8+m
      indices[l]=j*3;weights[l]=(1-dx)*(1-dy)*(1-dz)
    }
  }
  for(const [k,j] of cells)for(const d of offsets){
    const i=cells.get(k+d)
    if(i!==undefined)connections.push(3*i,3*j)
  }
  const nodes=Uint32Array.from(representative),edges=Uint32Array.from(connections)
  const buffer=()=>new Float32Array(nodes.length*3)
  const pos=buffer(),speed=buffer(),last=buffer(),moving=buffer(),force=buffer(),before=buffer()
  const freedom=Float32Array.from(nodes,k=>influence[k/3-start])
  const owns=i=>i>=start&&i<end&&influence[i-start]>.01
  let ready=false,awake=false,held=0,quiet=0
  function reset(){
    ready=awake=false
    quiet=held=0
    pos.fill(0);speed.fill(0)
  }
  function displacement(i,d){
    let t=0
    for(let j=i*8;j<i*8+8;j++)t+=weights[j]*pos[indices[j]+d]
    return t*influence[i]
  }

  // Distribute hand pressure over a finite contact area. Limit the
  // impulse per substep. Pins use the same constraint without teleporting
  // any part of the panel across an adjacent turn.
  function grip(i,goal,out,h){
    const k=i*3
    const x=goal[0]-out[k]-displacement(i-start,0)
    const y=goal[1]-out[k+1]-displacement(i-start,1)
    const z=goal[2]-out[k+2]-displacement(i-start,2)
    const rate=min(1,2.6*h/max(1e-6,hypot(x,y,z)))
    const radius2=145*145
    for(let n=0;n<nodes.length;n++){
      const j=nodes[n]
      const r2=((points[k]-points[j])**2+(points[k+1]-points[j+1])**2+(points[k+2]-points[j+2])**2)/radius2
      if(r2>=1)continue
      const w=rate*(1-r2)**2*freedom[n],a=n*3
      pos[a]+=w*x;pos[a+1]+=w*y;pos[a+2]+=w*z
      speed[a]+=w*x/h;speed[a+1]+=w*y/h;speed[a+2]+=w*z/h
    }
  }
  function step(out,physical,dt,scale,{pins,drag}={}){
    let fresh=!ready||!(dt>0&&dt<=.15)
    if(fresh)reset()
    const pull=drag&&owns(drag.i)
    const fixed=pins?.size?[...pins].filter(([i])=>owns(i)):[]
    let travel=0
    for(let i=0;i<nodes.length;i++){
      const k=nodes[i]
      for(let j=0;j<3;j++){
        const q=3*i+j,v=out[k+j]
        const change=fresh?0:v-last[q]
        travel=max(travel,Math.abs(change))
        moving[q]=fresh?0:change/dt
        last[q]=v
      }
    }
    if(travel>.15*scale){
      reset()
      fresh=true;travel=0
      moving.fill(0)
    }
    const movingSupport=travel>.00012
    ready=true
    if(!pull&&!fixed.length&&!held&&!awake&&!movingSupport)return
    before.set(pos)
    const {warp,weft,shear,damping,bend,weight}=physical
    const length=pitch*scale
    const wave=(.4+(warp+weft)*.0038+.002*shear)*sqrt(92/weight)
    const interval=fresh?.16:dt
    const steps=ceil(interval*max(120,2.5*wave/length)),h=interval/steps
    const loss=exp(-h*(4.6+.18*damping))
    const rate=(wave/length)**2
    for(let r=0;r<steps;r++){
      force.fill(0)
      // The neighbouring cells carry changes in tension through the folds.
      for(let e=0;e<edges.length;e+=2){
        const a=edges[e],b=edges[e+1]
        for(let c=0;c<3;c++){
          const f=pos[b+c]-pos[a+c]
          force[a+c]+=f;force[b+c]-=f
        }
      }
      for(let n=0;n<nodes.length;n++){
        const free=freedom[n]
        const suspension=9.81/((.065+.204*free)*scale)
        const binding=(1-free)*(800+6*bend)
        for(let c=0;c<3;c++){
          const i=3*n+c
          // Lifting slack removes tension, allowing gravity to bring it
          // back down. Below equilibrium the hanging yarns take up load.
          const load=c!==1?suspension*pos[i]:
            pos[i]>0?9.81*Math.tanh(pos[i]/(.04*scale)):pos[i]*(240+weft*3)
          const acc=force[i]*rate-load-binding*pos[i]
          speed[i]=moving[i]+(speed[i]-moving[i])*loss+acc*h
          pos[i]+=h*(speed[i]-moving[i])
        }
      }
      if(pull)grip(drag.i,drag.t,out,h)
      for(const [i,goal] of fixed)grip(i,goal,out,h)
      // Keep the displacement continuous across a loaded crease.
      const span=length*(.81-.0022*shear)
      for(let e=0;e<edges.length;e+=2){
        const a=edges[e],b=edges[e+1]
        const x=pos[b]-pos[a],y=pos[b+1]-pos[a+1],z=pos[b+2]-pos[a+2]
        const d=x*x+y*y+z*z
        if(d<=span*span)continue
        const f=.5*(1-span/sqrt(d))
        pos[a]+=x*f;pos[a+1]+=y*f;pos[a+2]+=z*f
        pos[b]-=x*f;pos[b+1]-=y*f;pos[b+2]-=z*f
      }
    }
    // A pinned panel can come to rest away from its hanging shape.
    // Keep animating the neighbouring folds until they too are still.
    let peak=0
    for(let i=0;i<pos.length;i++){
      peak=max(peak,Math.abs(pos[i]-before[i])/interval)
      if(!fixed.length)peak=max(peak,Math.abs(pos[i])*9)
    }
    quiet=pull||movingSupport||fixed.length!==held||peak>.004?0:quiet+interval
    awake=quiet<.10
    held=fixed.length
    if(!awake&&!held&&!movingSupport){pos.fill(0);speed.fill(0);return}
    for(let i=0;i<influence.length;i++)if(influence[i]){
      const k=3*(i+start)
      out[k]+=displacement(i,0)
      out[k+1]+=displacement(i,1)
      out[k+2]+=displacement(i,2)
    }
  }
  return {step,owns,reset,active:()=>awake}
}
