import {Vector3} from 'three'
import {clamp,smooth} from './contact.js'

// A probe translates all affected points parallel to one normal. The
// projected area of each triangle therefore stays constant, and its signed
// swept volume is that area times the mean travel of its three corners.
// Work on the rendered triangulation, not just the coarse control vertices.
export function createProbeBalance(){
  let travel=new Float32Array(0),support=new Float32Array(0)
  const a=new Vector3(),b=new Vector3(),c=new Vector3()
  return function begin(region,axis,depth){
    const {positions:p,triangles:t,count}=region
    if(count>travel.length){
      travel=new Float32Array(count)
      support=new Float32Array(count)
    }else{
      travel.fill(0,0,count)
      support.fill(0,0,count)
    }
    function record(i,d,radial,height){
      travel[i]=d
      // Only redistribute on a collar outside the sphere. Fade steep
      // sides, back-facing skin and the outer boundary to zero.
      if(radial<=1||radial>=2.3)return
      const facing=a.fromArray(region.normals,3*i).dot(axis)
      support[i]=smooth((radial-1)/.4)*smooth((2.3-radial)/.6)*
        smooth((height+.95)/.65)*smooth(facing*2)
    }
    function finish(){
      let lost=0,capacity=0
      for(let k=0;k<t.length;k+=3){
        const i=t[k],j=t[k+1],l=t[k+2]
        const d=travel[i]+travel[j]+travel[l],w=support[i]+support[j]+support[l]
        if(!d&&!w)continue
        a.fromArray(p,3*i)
        b.fromArray(p,3*j).sub(a)
        c.fromArray(p,3*l).sub(a)
        const area=b.cross(c).dot(axis)/6
        lost+=d*area
        capacity+=w*area
      }
      // A narrow or folded region may have too little support. Prefer a
      // residual volume error to a spike or pulling an opposite surface.
      if(lost<=0||capacity<1e-12)return
      const rise=clamp(lost/capacity,0,Math.min(.003,depth*.3))
      for(let i=0;i<count;i++)if(support[i]){
        a.fromArray(p,3*i).addScaledVector(axis,rise*support[i]).toArray(p,3*i)
      }
    }
    return {record,finish}
  }
}
