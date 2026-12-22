// The template's original polygon partition is stronger than a vertex count.
// Accept either diagonal and either winding of every quad. Require exactly
// one copy of each polygon. This rejects a wrong order and new hole fills
// even when the artist's DCC preserved the total vertex and triangle counts.
const checked=new WeakMap(),threshold=1.2e-5,cell=threshold*2
function key(a,b,c,n){
  if(a>b){const x=a;a=b;b=x}
  if(b>c){const x=b;b=c;c=x}
  if(a>b){const x=a;a=b;b=x}
  return (a*n+b)*n+c
}
const gridKey=(u,v)=>Math.floor(u/cell)*262144+Math.floor(v/cell)
function indexLayout(t){
  if(checked.has(t))return checked.get(t)
  const triangles=new Map(),grid=new Map(),size=t.count
  for(let i=0;i<t.faces.length;i+=4){
    const a=t.vertex[t.faces[i]],b=t.vertex[t.faces[i+1]],c=t.vertex[t.faces[i+2]],d=t.vertex[t.faces[i+3]]
    triangles.set(key(a,b,c,size),i)
    if(d!==undefined){
      triangles.set(key(b,c,d,size),i+1)
      triangles.set(key(c,d,a,size),i+2)
      triangles.set(key(d,a,b,size),i+3)
    }
  }
  for(let i=0;i<t.vertex.length;i++){
    const j=t.tex[i]*2,h=gridKey(t.uv[j],t.uv[j+1])
    if(!grid.has(h))grid.set(h,[])
    grid.get(h).push(i)
  }
  const result={triangles,grid}
  checked.set(t,result)
  return result
}
function near(t,grid,u,v){
  let best=threshold**2,found
  const h=gridKey(u,v)
  for(let a=-1;a<=1;a++)for(let b=-1;b<=1;b++){
    const layouts=grid.get(h+262144*a+b)
    if(!layouts)continue
    for(const layout of layouts){
      const j=t.tex[layout]*2
      const d=(u-t.uv[j])**2+(v-t.uv[j+1])**2
      if(d>best+1e-16)continue
      const id=t.vertex[layout]
      if(!found||d<best-1e-16){best=d;found=[id]}
      else if(!found.includes(id))found.push(id)
    }
  }
  return found
}
function uvTable(mesh,t,grid){
  if(!mesh.uv.length||mesh.tex.some(i=>i<0))throw Error('Missing UVs. Choose original point order if this mesh still follows the template.')
  const transforms=[[1,0,'original'],[2,0,'packed atlas']]
  if(t.slot==='body')transforms.push([1,1,'body tile'])
  // V may have been inverted by a glTF exporter.
  const attempts=[]
  for(const [sx,ox,key] of transforms)for(const flip of [false,true]){
    const get=i=>near(t,grid,mesh.uv[i*2]*sx+ox,flip?1-mesh.uv[i*2+1]:mesh.uv[i*2+1])
    let score=0
    for(let i=0;i<mesh.tex.length;i+=Math.max(1,Math.floor(mesh.tex.length/191)))if(get(mesh.tex[i]))score++
    attempts.push({get,score,mode:key+(flip?' · flipped V':'')})
  }
  const {get,score,mode}=attempts.sort((a,b)=>b.score-a.score)[0]
  const table=[]
  if(score)for(const id of mesh.tex){
    if(table[id])continue
    const found=get(id)
    if(!found)throw Error('UV '+(id+1)+' differs from the template. Restore the UVs or use original point order.')
    table[id]=found
  }
  if(!score)throw Error('This UV set does not match the selected template. Restore the UVs or use original point order.')
  return {table,mode}
}
export function matchTemplate(mesh,t,{byUV=true,seamToleranceCm=.01}={}){
  const n=mesh.positions.length/3,src=mesh.triangles
  if(src.length!==t.triangleCount*3||n<t.count)throw Error('This part needs '+t.count.toLocaleString('en-US')+' template points and '+t.triangleCount.toLocaleString('en-US')+' triangles. Found '+n.toLocaleString('en-US')+' and '+(src.length/3).toLocaleString('en-US')+'.')
  const {triangles,grid}=indexLayout(t)
  const {table,mode}=byUV?uvTable(mesh,t,grid):{mode:'point order'}
  const map=new Int32Array(n).fill(-1),used=new Uint8Array(t.faces.length/4)
  if(!byUV){
    if(n===t.count)for(let i=0;i<n;i++)map[i]=i
    else if(n===t.vertex.length)map.set(t.vertex)
    else throw Error('The point count changed. Use the original UVs to join split seams.')
  }
  function assign(source,dest){
    if(map[source]!==-1&&map[source]!==dest)throw Error('UVs map one point to multiple template vertices. Check the seams and vertex order.')
    map[source]=dest
  }
  if(byUV){
    const ambiguous=new Set(),multi=new Set()
    for(let i=0;i<src.length;i++){
      const ids=table[mesh.tex[i]]
      if(ids.length===1)assign(src[i],ids[0])
      else{
        ambiguous.add(src[i])
        for(const j of ids)multi.add(j)
      }
    }
    // At the teeth seams even two *adjacent* points can share a UV.
    // Look for the second chart on that welded point first, including
    // a duplicate at the same position in a fully split GLB.
    if(ambiguous.size){
      const p=mesh.positions,known=new Map()
      for(let i=0;i<n;i++)if(multi.has(map[i]))known.set(map[i],i)
      for(const i of ambiguous)if(map[i]===-1){
        let d=seamToleranceCm,nearest=-1
        for(const [id,k] of known){
          const error=Math.hypot(p[3*i]-p[3*k],p[3*i+1]-p[3*k+1],p[3*i+2]-p[3*k+2])
          if(error<d){nearest=id;d=error}
        }
        if(nearest>=0)assign(i,nearest)
      }
    }
  }
  const mismatch=i=>Error('Triangle '+(i/3+1)+' has different connections from the template. '+(byUV?'Keep the original UV layout and polygon boundaries.':'Try UV matching if a tool reordered points.'))
  for(let i=0;i<src.length;i+=3){
    const a=src[i],b=src[i+1],c=src[i+2]
    let code
    if(byUV){
      // The teeth layout has overlapping UVs. The neighboring triangle
      // disambiguates these without using the imported point order.
      const A=table[mesh.tex[i]],B=table[mesh.tex[i+1]],C=table[mesh.tex[i+2]]
      let pa,pb,pc
      for(const x of A)for(const y of B)for(const z of C){
        const k=triangles.get(key(x,y,z,t.count))
        if(k===undefined||map[a]>=0&&map[a]!==x||map[b]>=0&&map[b]!==y||map[c]>=0&&map[c]!==z)continue
        if(code!==undefined&&code!==k)throw Error('Two template faces share ambiguous UVs. Use original point order.')
        code=k;pa=x;pb=y;pc=z
      }
      if(code===undefined)throw mismatch(i)
      assign(a,pa);assign(b,pb);assign(c,pc)
    }else code=triangles.get(key(map[a],map[b],map[c],t.count))
    if(code===undefined)throw mismatch(i)
    const face=code>>2,mask=1<<(code&3)
    if(used[face]&mask)throw Error('Duplicated triangle in template face '+(face+1)+'.')
    used[face]|=mask
  }
  for(let i=0;i<used.length;i++){
    const ok=t.faces[i*4+3]<0?used[i]===1:used[i]===5||used[i]===10
    if(!ok)throw Error('Inconsistent triangulation in polygon '+(i+1)+'. Keep the original template faces.')
  }
  const positions=new Float32Array(t.count*3),seen=new Uint8Array(t.count)
  let split=0,maxSeamCm=0
  for(let i=0;i<n;i++){
    const dest=map[i],d=dest*3,s=i*3,p=mesh.positions
    if(dest<0)throw Error('Unused point '+(i+1)+' in the uploaded mesh.')
    if(seen[dest]){
      split++
      maxSeamCm=Math.max(maxSeamCm,Math.hypot(positions[d]-p[s],positions[d+1]-p[s+1],positions[d+2]-p[s+2]))
    }else{
      positions[d]=p[s];positions[d+1]=p[s+1];positions[d+2]=p[s+2]
      seen[dest]=1
    }
  }
  if(seen.includes(0))throw Error('Incomplete correspondence. Some template points are missing.')
  if(maxSeamCm>seamToleranceCm)throw Error('Open UV seam of '+(maxSeamCm*10).toFixed(2)+' mm. Weld the two sides before fitting.')
  return {positions,map,split,maxSeamCm,mode,byUV,slot:t.slot,ids:t.ids}
}
