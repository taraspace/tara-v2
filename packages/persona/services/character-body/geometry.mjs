// Choose a non-folding diagonal first and avoid skinny triangles second.
// Match the model's float32 precision when comparing near-symmetric quads.
const f=Math.fround
function norm(x,y,z){
  return f(Math.sqrt(f(f(f(x*x)+f(y*y))+f(z*z))))
}

function triangle(p,a,b,c){
  const ax=f(p[b]-p[a]),ay=f(p[b+1]-p[a+1]),az=f(p[b+2]-p[a+2])
  const bx=f(p[c]-p[b]),by=f(p[c+1]-p[b+1]),bz=f(p[c+2]-p[b+2])
  const nx=f(f(ay*bz)-f(az*by)),ny=f(f(az*bx)-f(ax*bz)),nz=f(f(ax*by)-f(ay*bx))
  const ab=norm(ax,ay,az),bc=norm(bx,by,bz)
  const ca=norm(f(p[a]-p[c]),f(p[a+1]-p[c+1]),f(p[a+2]-p[c+2]))
  const area=norm(nx,ny,nz)
  const ratio=area?f(f(f(f(ab*bc)*ca)/area)/Math.min(ab,bc,ca)):Infinity
  return {nx,ny,nz,ratio}
}

function diagonal(p,a,b,c,d){
  const u=triangle(p,a,b,c),v=triangle(p,a,c,d)
  return {
    reversed:f(f(f(u.nx*v.nx)+f(u.ny*v.ny))+f(u.nz*v.nz))<0,
    cost:Math.max(u.ratio,v.ratio)
  }
}

export function surface({base,faces,positions,texcoords,u,v}){
  // Weld seams by position and UV pair, preserving the editor's ordering.
  const keys=Uint32Array.from(positions,(id,i)=>id*u.length+texcoords[i])
  const unique=Uint32Array.from(new Set(keys)).sort()
  const byKey=new Map()
  const baseIndex=new Uint32Array(unique.length),uv=new Float32Array(unique.length*2)
  for(let i=0;i<unique.length;i++){
    const key=unique[i],tex=key%u.length
    baseIndex[i]=(key-tex)/u.length
    uv[i*2]=u[tex];uv[i*2+1]=v[tex]
    byKey.set(key,i)
  }
  const quads=Uint32Array.from(faces,id=>byKey.get(keys[id]))
  return {base,diagonal:chooseDiagonals(base,faces,positions),quads,baseIndex,uv}
}

export function chooseDiagonals(base,faces,positions){
  const flip=new Uint8Array(faces.length/4)
  for(let i=0;i<faces.length;i+=4){
    const a=3*positions[faces[i]],b=3*positions[faces[i+1]]
    const c=3*positions[faces[i+2]],d=3*positions[faces[i+3]]
    const ac=diagonal(base,a,b,c,d),bd=diagonal(base,b,c,d,a)
    flip[i/4]=ac.reversed!==bd.reversed?ac.reversed:ac.cost>bd.cost
  }
  return flip
}

export function masks({meta,vertexCount}){
  const regions=new Map()
  for(const [key,points] of Object.entries(meta.part_weights)){
    const name=key.replace(/_[lr]$/,'')
    if(!regions.has(name))regions.set(name,new Float32Array(vertexCount))
    const values=regions.get(name)
    for(const [i,w] of points)values[i]+=w
  }
  const data=new Uint8ClampedArray(vertexCount*regions.size)
  let offset=0
  for(const values of regions.values()){
    for(const value of values)data[offset++]=f(value*255)
  }
  return {regionNames:Array.from(regions.keys()),masks:new Uint8Array(data.buffer)}
}
