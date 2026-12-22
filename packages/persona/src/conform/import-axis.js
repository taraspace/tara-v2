export function extent(p){
  const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity]
  for(let i=0;i<p.length;i++){
    const k=i%3
    if(!Number.isFinite(p[i]))throw Error('The mesh contains invalid coordinates.')
    if(p[i]<lo[k])lo[k]=p[i]
    if(p[i]>hi[k])hi[k]=p[i]
  }
  return {lo,hi,span:lo.map((v,k)=>hi[k]-v)}
}

// OBJ has no standard up vector. Compare depth to height (not width,
// since the arms of a T-pose can span more than the person's height).
// A separate head or wig may still be in the body’s world coordinates.
export function inferUp({lo,hi,span},part){
  const [width,y,z]=span
  if(part==='combined'||part==='body')return z>1.5*y?'z':'y'
  const atHead=(axis,other)=>lo[axis]>1.5*width&&hi[axis]>3*Math.max(Math.abs(lo[other]),Math.abs(hi[other]))
  if(atHead(2,1))return 'z'
  if(atHead(1,2))return 'y'
  // A long cut can hang from the scalp. Avoid flipping short, wide styles
  // on bounds alone. The wig fitter can check the scalp in either frame.
  if(part==='hair'){
    if(z>1.18*Math.max(width,y))return 'z'
    if(y>1.18*Math.max(width,z))return 'y'
    return null
  }
  return z>1.3*y?'z':'y'
}
