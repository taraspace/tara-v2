// A knit spans the outer envelope of all five moving toes. Re-evaluate
// support planes on the current skin. Sampling the same material rays in
// a frame attached to the ball keeps the stitch order and UVs continuous.
import {Vector3} from 'three'
import {smooth} from '../math/mesh.js'

const vec=()=>new Vector3()
const directions=[]
for(let i=0;i<160;i++){
  const z=-.4+1.4*(i+.5)/160,s=Math.sqrt(1-z*z),a=i*Math.PI*(3-Math.sqrt(5))
  directions.push(s*Math.cos(a),s*Math.sin(a),z)
}
for(let i=0;i<28;i++)directions.push(Math.cos(i*Math.PI/14),Math.sin(i*Math.PI/14),0)
const dirs=new Float32Array([...directions,0,0,1])

export function toeEnvelope(body,shell,sign,plane=.12){
  const {ref,count}=shell
  const samples=[],ring=[],stitches=[]
  const p=body.anchor
  for(let i=0;i<p.length;i+=3){
    if(p[i]*sign>0&&p[i+1]<.098&&p[i+2]>plane-.034)samples.push(i)
  }
  for(let i=0;i<count*3;i+=3){
    if(sign*ref[i]<=0||ref[i+1]>.097)continue
    if(Math.abs(ref[i+2]-plane)<.00001)ring.push(i)
    if(ref[i+2]>plane-.031)stitches.push(i)
  }
  if(ring.length<10||!samples.length)return
  const origin=vec(),x=vec(),y=vec(),z=vec(),v=vec()
  const center=array=>{
    origin.set(0,0,0)
    for(const i of ring)origin.add(v.fromArray(array,i))
    return origin.multiplyScalar(1/ring.length)
  }
  const c=center(ref).clone()
  const weight=stitches.map(i=>smooth(plane-.031,plane-.004,ref[i+2]))
  const shift=stitches.map(i=>smooth(plane,plane+.025,ref[i+2]))
  const coeff=new Float32Array(samples.length*3)
  const support=new Float32Array(dirs.length/3)
  function update(skin,offset,position=shell.attrs.position,inflate){
    center(position)
    x.set(0,0,0)
    y.set(0,0,0)
    for(const i of ring){
      v.fromArray(position,i).sub(origin)
      x.addScaledVector(v,ref[i]-c.x)
      y.addScaledVector(v,ref[i+1]-c.y)
    }
    x.normalize();z.crossVectors(x,y).normalize();y.crossVectors(z,x)
    origin.addScaledVector(z,-.015)
    for(let k=0;k<samples.length;k++){
      v.fromArray(skin,samples[k]).sub(origin)
      coeff[3*k]=x.dot(v);coeff[3*k+1]=y.dot(v);coeff[3*k+2]=z.dot(v)
    }
    // Rotate the forward rays part-way toward the line to the toes.
    let ax=0,ay=0,az=0
    for(let k=0;k<samples.length;k++){
      if(p[samples[k]+2]<.164)continue
      ax+=coeff[3*k];ay+=coeff[3*k+1];az+=coeff[3*k+2]
    }
    const length=Math.hypot(ax,ay,az)||1
    const twist=.68*Math.atan2(ay,Math.max(length*.2,az))
    for(let j=0;j<dirs.length;j+=3){
      const a=dirs[j],b=dirs[j+1],c=dirs[j+2]
      let d=0
      for(let k=0;k<coeff.length;k+=3)d=Math.max(d,a*coeff[k]+b*coeff[k+1]+c*coeff[k+2])
      // Straight edges between stitches can cut inside the support planes.
      // Reserve the extra room for the underside of curled toes (-local Y).
      support[j/3]=d+offset+.00045+.00045*smooth(.1,.65,-b)
    }
    for(let t=0;t<stitches.length;t++){
      const i=stitches[t]
      const angle=twist*shift[t],ca=Math.cos(angle),sa=Math.sin(angle)
      let a=ref[i]-c.x
      let b=(ref[i+1]-c.y)*ca+(ref[i+2]-c.z)*sa
      let h=(ref[i+2]-c.z)*ca-(ref[i+1]-c.y)*sa+.015
      // Preview stitches already follow skin anchors. Keep each ray
      // instead of sliding across the toe while the bridge eases in.
      if(inflate!=null){
        v.fromArray(position,i).sub(origin)
        a=v.dot(x);b=v.dot(y);h=v.dot(z)
      }
      let ratio=Infinity
      for(let j=0;j<dirs.length;j+=3){
        const d=a*dirs[j]+b*dirs[j+1]+h*dirs[j+2]
        if(d>0&&d*ratio>support[j/3])ratio=support[j/3]/d
      }
      if(!Number.isFinite(ratio)||inflate!=null&&ratio<=1)continue
      v.copy(origin).addScaledVector(x,a*ratio).addScaledVector(y,b*ratio).addScaledVector(z,h*ratio)
      const w=weight[t]*(inflate??1)
      // Preserve minimum normal clearance where the shell transitions
      // from skin stitches to radial support. The two curves need not
      // coincide at the sides of the ball during a deeply rolled stance.
      if(w<1&&position===shell.attrs.position){
        const n=shell.normal,dist=(v.x-position[i])*n[i]+(v.y-position[i+1])*n[i+1]+(v.z-position[i+2])*n[i+2]
        const add=Math.max(0,.00025-dist)*(1-smooth(.70,1,w))
        v.x+=add*n[i];v.y+=add*n[i+1];v.z+=add*n[i+2]
      }
      position[i]+=(v.x-position[i])*w
      position[i+1]=Math.max(0,position[i+1]+(v.y-position[i+1])*w)
      position[i+2]+=(v.z-position[i+2])*w
    }
  }
  return update
}
