// Linear interpolation cannot move a vertex outside the interpolated
// bounds of the source keys. Cache each key once in the decoder worker.
const cache=new WeakMap()
function bounds(p){
  let b=cache.get(p)
  if(b)return b
  b=[Infinity,Infinity,Infinity,-Infinity,-Infinity,-Infinity]
  for(let i=0;i<p.length;i+=3)for(let k=0;k<3;k++){
    b[k]=Math.min(b[k],p[i+k])
    b[k+3]=Math.max(b[k+3],p[i+k])
  }
  cache.set(p,b)
  return b
}
export function envelope(a,b,t){
  const first=bounds(a),last=t?bounds(b):first
  return first.map((x,k)=>x+(last[k]-x)*t+(k<3?-.002:.002))
}
