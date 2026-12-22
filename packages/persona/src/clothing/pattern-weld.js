// Adjacent spans share endpoints. A disabled span must never suppress
// a live join, even when it comes first or reverses the same pair.
export function seamTable(pattern){
  const seams=[],seen=new Map(),seamPairs=pattern.seams.map(()=>[])
  function connect(index,i,j){
    if(i===j)return
    const {strength=1,tear}=pattern.seams[index]
    const key=Math.min(i,j)*65536+Math.max(i,j)
    let id=seen.get(key)
    if(id===undefined){
      id=seams.length
      seen.set(key,id)
      seams.push([i,j,{strength,tear}])
    }else if(!seams[id][2].strength&&strength)seams[id]=[i,j,{strength,tear}]
    if(strength)seamPairs[index].push(id)
  }
  return {connect,seams,seamPairs}
}

// Each pattern keeps its UV seams for rendering. Sewn vertices share a
// single particle in the solver, including where multiple seams meet.
export function weld(pattern){
  const parent=Int32Array.from({length:pattern.positions.length/3},(_,i)=>i)
  function root(i){
    while(parent[i]!==i)i=parent[i]=parent[parent[i]]
    return i
  }
  for(const [a,b,s] of pattern.seams)if(s?.strength!==0)parent[root(a)]=root(b)
  const ids=new Map(),groups=[]
  const map=parent.map((_,i)=>{
    const r=root(i)
    if(!ids.has(r))ids.set(r,groups.push([])-1)
    const id=ids.get(r)
    groups[id].push(i)
    return id
  })
  return {map,groups}
}
