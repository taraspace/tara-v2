import {suspendedSheet} from './suspended-sheet.js'
import {shawlSolve} from './shawl-solve.js'
import {layerTree} from './cloth-contact.js'

// A coarse particle net is sewn into each panel. Interpolate displacement
// rather than position so the seam allowance, rolled edges and decorative
// threads keep their shape between nodes. All distances here are in metres.
export function clothSheet(cut,s){
  if(s.wrap)return shawlSolve(cut,s)
  const {start,end,w,h,cols,rows,closed,region}=s
  const width=closed?cols:cols+1,count=width*(rows+1)
  const hanging=s.suspended||region==='train'||region==='chiffon',skirt=region==='pleat'
  const sources=new Uint32Array(count),free=new Float32Array(count)
  const edges=[],types=[]
  const at=(x,y)=>y*width+x%width
  function link(i,j,kind){edges.push(i*3,j*3);types.push(kind)}
  for(let y=0;y<=rows;y++)for(let x=0;x<width;x++){
    const i=at(x,y),v=y/rows
    sources[i]=3*(start+y*h/rows*(w+1)+x*w/cols)
    free[i]=Math.min(1,Math.max(0,(v-(skirt?.08:.24))*2.55))
    if(y)link(i,at(x,y-1),0)
    if(y>1)link(i,at(x,y-2),3)
    if(x<cols){
      link(i,at(x+1,y),1)
      if(y){
        link(i,at(x+1,y-1),2)
        link(at(x+1,y),at(x,y-1),2)
      }
    }
    if(closed||x+2<width)link(i,at(x+2,y),3)
  }
  // Project the applique and hem stitching onto their own pattern piece
  // once, in rest space. A train edge never sticks to the adjacent layer.
  const indices=[]
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const i=start+y*(w+1)+x,k=i+w+1
    indices.push(i,k,k+1,i,k+1,i+1)
  }
  const tree=layerTree({positions:cut.positions,indices})
  const border=start+(w+1)*(h+1)
  const trim=hanging?new Uint32Array(3*(end-border)):null
  const uvTrim=hanging?new Float32Array(trim.length):null
  const corners=new Uint32Array((end-start)*4),weights=new Float32Array(corners.length)
  for(let i=start;i<end;i++){
    const local=i-start
    let u=local%(w+1),v=Math.floor(local/(w+1))
    if(v>h){
      if(!tree.closest(...cut.positions.subarray(3*i,3*i+3),Infinity,null))throw Error('Unbound cloth trim')
      const f=tree.face,a=indices[f]-start,b=indices[f+1]-start,c=indices[f+2]-start
      if(hanging){
        trim.set([a+start,b+start,c+start],3*(i-border))
        uvTrim.set([1-tree.u-tree.v,tree.u,tree.v],3*(i-border))
      }
      const sample=fn=>fn(a)*(1-tree.u-tree.v)+fn(b)*tree.u+fn(c)*tree.v
      u=sample(n=>n%(w+1));v=sample(n=>Math.floor(n/(w+1)))
    }
    u*=cols/w;v*=rows/h
    const x=Math.min(cols-1,Math.floor(u)),y=Math.min(rows-1,Math.floor(v)),dx=u-x,dy=v-y
    corners.set([3*at(x,y),3*at(x+1,y),3*at(x,y+1),3*at(x+1,y+1)],4*local)
    weights.set([(1-dx)*(1-dy),dx*(1-dy),(1-dx)*dy,dx*dy],4*local)
  }
  const links=new Uint32Array(edges),lengths=new Float32Array(types.length)
  if(hanging)return suspendedSheet(cut,s,{corners,weights,sources,links,types,trim,uvTrim,border})
  const buffer=()=>new Float32Array(count*3)
  const p=buffer(),prev=buffer(),base=buffer(),target=buffer(),delta=buffer()
  let ready=false
  // Verlet integration with structural, shear and two-edge bend constraints.
  // The reference cut supplies a soft return, strongest near the attachments.
  return function solve(out,physical,dt,body,scale){
    const reset=!ready||!(dt>0&&dt<=.15)
    for(let i=0;i<count;i++){
      const a=3*i,b=sources[i]
      for(let j=0;j<3;j++)target[a+j]=out[b+j]
    }
    if(!ready){
      for(let e=0;e<types.length;e++){
        const i=sources[links[2*e]/3],j=sources[links[2*e+1]/3]
        const q=cut.positions
        lengths[e]=.001*scale*Math.hypot(q[i]-q[j],q[i+1]-q[j+1],q[i+2]-q[j+2])
      }
      ready=true
    }
    if(reset){p.set(target);prev.set(p);base.set(target)}
    const {bend,weight,damping,warp,weft,shear,thickness}=physical
    const steps=reset?20:Math.ceil(dt*60),h=reset?1/60:dt/steps
    const drag=Math.exp(-h*(reset?18:2.2+.23*damping+2.3*Math.sqrt(92/weight)))
    const stiffness=[.43+.0056*warp,.34+.0065*weft,.06+.006*shear,.012+.0068*bend]
    const mass=Math.sqrt(92/weight),flex=1/(1+.025*bend)
    const allowance=(skirt?.064:.055)*scale*flex
    const tension=(skirt?131:185)*(1+.023*bend)*mass
    for(let step=1;step<=steps;step++){
      const t=step/steps
      for(let i=0;i<count;i++){
        const f=free[i]
        const spring=1-Math.exp(-tension*h*h/(.04+f*f))
        for(let j=i*3;j<i*3+3;j++){
          const guide=base[j]+(target[j]-base[j])*t
          const move=(p[j]-prev[j])*drag-(j===3*i+1?9.81*h*h*f:0)
          prev[j]=p[j]
          p[j]=f?p[j]+move+spring*(guide-p[j]-move):guide
        }
      }
      for(let iter=0;iter<3;iter++){
        // Alternating sweep avoids winding up a closed skirt in one direction.
        const reverse=(step+iter)%2
        for(let k=0;k<types.length;k++){
          const e=reverse?types.length-k-1:k
          const i=links[2*e],j=links[2*e+1],a=free[i/3],b=free[j/3]
          if(a+b===0)continue
          const x=p[i]-p[j],y=p[i+1]-p[j+1],z=p[i+2]-p[j+2]
          const d=Math.sqrt(x*x+y*y+z*z)
          const pull=(1-lengths[e]/Math.max(.00001,d))*stiffness[types[e]]/(a+b)
          const l=pull*a,r=pull*b
          p[i]-=x*l;p[i+1]-=y*l;p[i+2]-=z*l
          p[j]+=x*r;p[j+1]+=y*r;p[j+2]+=z*r
        }
      }
      for(let i=0;i<count;i++){
        const j=i*3,f=free[i]
        if(!f)continue
        const x=p[j]-base[j]-(target[j]-base[j])*t
        const y=p[j+1]-base[j+1]-(target[j+1]-base[j+1])*t
        const z=p[j+2]-base[j+2]-(target[j+2]-base[j+2])*t
        const d=Math.sqrt(x*x+y*y+z*z)
        if(d>allowance*f){
          const trim=1-allowance*f/d
          p[j]-=x*trim;p[j+1]-=y*trim;p[j+2]-=z*trim
        }
        p[j+1]=Math.max(.002,p[j+1])
        if((step===steps||step%3===0)&&body.closest(p[j],p[j+1],p[j+2],.023,null)){
          const diff=.005+thickness*.001-body.dx*body.nx-body.dy*body.ny-body.dz*body.nz
          if(diff>0){
            p[j]+=body.nx*diff;p[j+1]+=body.ny*diff;p[j+2]+=body.nz*diff
          }
        }
      }
    }
    base.set(target)
    if(reset)prev.set(p)
    for(let i=0;i<p.length;i++)delta[i]=p[i]-target[i]
    for(let i=start,k=0;i<end;i++,k+=4)for(let a=0;a<3;a++){
      out[i*3+a]+=delta[corners[k]+a]*weights[k]+delta[corners[k+1]+a]*weights[k+1]
        +delta[corners[k+2]+a]*weights[k+2]+delta[corners[k+3]+a]*weights[k+3]
    }
  }
}
