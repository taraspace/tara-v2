// An edge is a chain of springs. Work in the fitted flat cut (metres)
// before welding so an eased seam keeps each side's own elastic length.
// The solver uses the same length constraint for a stitch and a spring.
export function addEdgeElastic(pattern,map,pinned,tacks){
  const {rest2d,elastic}=pattern
  const fixed=new Set()
  for(const id of pinned)fixed.add(map[id])
  const springs=new Map()
  for(const [a,b,band] of elastic){
    if(!band.enabled||!band.strength)continue
    const i=map[a],j=map[b]
    if(i===j||fixed.has(i)&&fixed.has(j))continue
    const length=Math.hypot(rest2d[2*a]-rest2d[2*b],rest2d[2*a+1]-rest2d[2*b+1])
    if(length<1e-7)continue
    const target=length*band.ratio
    if(!(target>0&&target<=10))throw Error('Reduce the elastic segment length or spacing.')
    // Springs in series soften with subdivision. Scale inversely with
    // interval length up to the backend limit of 12 N/m at 20 mm.
    const k=band.strength*Math.min(12,.24/length)
    // Two elastic edges can share one welded interval. Sum their forces
    // before capping stiffness so the effective target remains unbiased.
    const key=Math.min(i,j)+':'+Math.max(i,j)
    const spring=springs.get(key)
    if(spring){
      spring[2]+=(target-spring[2])*k/(spring[3]+k)
      spring[3]+=k
    }else springs.set(key,[i,j,target,k])
  }
  for(const spring of springs.values()){
    spring[3]=Math.min(12,spring[3])
    tacks.push(spring)
  }
}
