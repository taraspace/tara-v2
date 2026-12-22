// All runtime geometry uses right-handed, Y-up coordinates and faces +Z.
export function normals(positions, triangles, out=new Float32Array(positions.length)) {
  out.fill(0)
  const p=positions,t=triangles,n=out,triangleCount=t.length
  for (let k=0;k<triangleCount;k+=3) {
    const i=3*t[k], j=3*t[k+1], l=3*t[k+2]
    const px=p[i], py=p[i+1], pz=p[i+2]
    const ax=p[j]-px, ay=p[j+1]-py, az=p[j+2]-pz
    const bx=p[l]-px, by=p[l+1]-py, bz=p[l+2]-pz
    const x=ay*bz-az*by, y=az*bx-ax*bz, z=ax*by-ay*bx
    n[i]+=x; n[i+1]+=y; n[i+2]+=z
    n[j]+=x; n[j+1]+=y; n[j+2]+=z
    n[l]+=x; n[l+1]+=y; n[l+2]+=z
  }
  const normalCount=n.length
  for (let i=0;i<normalCount;i+=3) {
    const x=n[i], y=n[i+1], z=n[i+2]
    // Degenerate faces leave a zero normal rather than producing NaNs.
    const inv=1/Math.sqrt(x*x+y*y+z*z||1)
    n[i]=x*inv; n[i+1]=y*inv; n[i+2]=z*inv
  }
  return n
}
export function expand(src, map, out=new Float32Array(map.length*3)) {
  for(let i=0,j=0;i<map.length;i++,j+=3){
    const k=3*map[i]
    out[j]=src[k];out[j+1]=src[k+1];out[j+2]=src[k+2]
  }
  return out
}
export function extent(pos,axis=1) {
  let lo=Infinity,hi=-Infinity
  for(let i=axis;i<pos.length;i+=3) {
    if(pos[i]<lo)lo=pos[i]
    if(pos[i]>hi)hi=pos[i]
  }
  return [lo,hi]
}
export function topology(n,triangles){
  // Two neighbors per incident face, kept in winding order.
  const offsets=new Uint32Array(n+1)
  for (let k=0;k<triangles.length;k++) offsets[triangles[k]+1]+=2
  for (let i=1;i<=n;i++) offsets[i]+=offsets[i-1]
  const neighbors=new Uint32Array(offsets[n]),cursor=offsets.slice()
  for(let i=0;i<triangles.length;i+=3) {
    const a=triangles[i],b=triangles[i+1],c=triangles[i+2]
    neighbors[cursor[a]++]=b;neighbors[cursor[a]++]=c
    neighbors[cursor[b]++]=c;neighbors[cursor[b]++]=a
    neighbors[cursor[c]++]=a;neighbors[cursor[c]++]=b
  }
  return {offsets,neighbors}
}
export function applySkin4(data) {
  const {jointIds,weights,offsets,baseIndex}=data
  const skinIndices=new Uint16Array(4*baseIndex.length),skinWeights=new Float32Array(skinIndices.length)
  for(let i=0;i<baseIndex.length;i++){
    const v=baseIndex[i],start=offsets[v],end=Math.min(start+4,offsets[v+1])
    let sum=0
    for(let q=start;q<end;q++)sum+=weights[q]
    for(let q=start;q<end;q++){
      const k=i*4+(q-start)
      skinIndices[k]=jointIds[q];skinWeights[k]=weights[q]/sum
    }
  }
  return {skinIndices,skinWeights}
}
export const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v))
export function smooth(a,b,x) {
  const u=clamp((x-a)/(b-a),0,1)
  return u*u*(3-2*u)
}
