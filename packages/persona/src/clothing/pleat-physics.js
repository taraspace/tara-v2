import {Vector3} from 'three'

// The two triangles on the sides of a vertical crease are (a,b,left)
// and (a,b,right). Use the neutral cut, never a frame of moving cloth.
export function pleatAngle(points,left,right,a,b){
  const at=i=>new Vector3().fromArray(points,3*i)
  const edge=at(b).sub(at(a)).normalize()
  const u=at(left).sub(at(a)),v=at(right).sub(at(a))
  const sine=-edge.dot(new Vector3().crossVectors(u,v))
  const cosine=edge.dot(u)*edge.dot(v)-u.dot(v)
  return Math.hypot(sine,cosine)<1e-12?0:Math.atan2(sine,cosine)
}

// Integrate the extra layer over the material represented by this particle.
// Otherwise changing particle distance changes the weight of the turned hem.
export function hemCoverage(pattern,i){
  const {pleats,uv,rowWidth:w}=pattern
  if(!pleats?.hem||!w)return 0
  const h=uv[i*2+1],above=uv[(i-w)*2+1],below=uv[(i+w)*2+1]
  const lo=below<h?(h+below)*.5:h,hi=above>h?(h+above)*.5:h
  return Math.min(1,Math.max(0,(pleats.hem*.001-lo)/Math.max(hi-lo,1e-6)))
}

export function addPleats(pattern,map,folds,tacks){
  const {pleats,creases,rest2d}=pattern
  const rest=pattern.lap?.neutral??pattern.positions
  for(const [a,b] of creases){
    const left=b-1,right=a+1
    const ids=[map[left],map[right],map[a],map[b]]
    if(new Set(ids).size<4)continue
    if(pleats.press>0){
      const angle=pleatAngle(rest,left,right,a,b)
      // Allow clearance for overlapping layers even at maximum pressure.
      const target=Math.sign(angle)*Math.min(2.86,Math.abs(angle)*1.12)
      folds.push([...ids,target,pleats.press*.01])
    }
    // A short line of stitches across each return holds the layers to
    // each other, never to the body. Fade the last stitch between rows.
    const y0=Math.abs(rest2d[a*2+1]),y1=Math.abs(rest2d[b*2+1])
    const span=Math.max(.0001,y1-y0)
    const fraction=Math.min(1,(pleats.stitch*.001-y0)/span)
    if(fraction>0){
      const i=b-1,j=b+1
      const length=Math.hypot(...[0,1,2].map(k=>rest[3*i+k]-rest[3*j+k]))
      if(length>1e-5&&map[i]!==map[j])tacks.push([map[i],map[j],length,Math.min(12,240*span*fraction)])
    }
  }
}
