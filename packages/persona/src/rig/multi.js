import {BufferAttribute} from 'three'
import {HEAD} from '../head/archive.js'

// Each FACIAL joint is below exactly one of the shared body bones. Keep
// that ancestor's body weight as the budget for its entire face branch.
// This preserves the body deformation at the neck seam even on deep bends.
export function multiWeightLayout(rig,b,m){
  const family=new Uint16Array(rig.bones.length)
  const index=new Map(rig.bones.map((bone,i)=>[bone,i]))
  for(const [i,bone] of rig.bones.entries())family[i]=i<rig.count?i:family[index.get(bone.parent)]
  const {offsets,weights,jointIds}=m.skin
  const rows=new Array(b.anchor.length/3),faceRows=[]
  const budget=new Float64Array(rig.count),used=budget.slice()
  let maximum=0,sets=1
  function store(list){
    const sum=list.reduce((v,a)=>v+a[1],0)
    if(!Number.isFinite(sum)||sum<=0)throw Error('Invalid multi-weight vertex.')
    for(const entry of list)entry[1]/=sum
    maximum=Math.max(maximum,list.length)
    return list.sort((a,b)=>b[1]-a[1]||a[0]-b[0])
  }
  function body(id){
    if(rows[id])return rows[id]
    const list=[]
    for(let j=offsets[id];j<offsets[id+1];j++)if(weights[j]>0)list.push([jointIds[j],weights[j]])
    return rows[id]=store(list)
  }
  function face(id){
    if(faceRows[id])return faceRows[id]
    rig.influences(id)
    const all=rig.full[id]
    if(id>=HEAD)return faceRows[id]=store(all.map(a=>a.slice()))
    const source=body(id),list=[]
    used.fill(0);budget.fill(0)
    for(const [k,w] of source)budget[k]=w
    for(const [k,w] of all)if(k>=rig.count)used[family[k]]+=w
    for(const [k,w] of all)if(k>=rig.count){
      const root=family[k]
      if(budget[root]>0)list.push([k,w*Math.min(1,budget[root]/used[root])])
    }
    for(const [k,w] of source)if(w-used[k]>1e-8)list.push([k,w-used[k]])
    return faceRows[id]=store(list)
  }
  function apply(g,name){
    const ids=rig.mapping.get(name)
    if(!ids)return
    const count=ids.length,selected=new Array(count)
    let n=1
    for(let i=0;i<count;i++){
      const row=ids[i]<0?body(b.baseIndex[i]):face(ids[i])
      selected[i]=row;n=Math.max(n,Math.ceil(row.length/4))
    }
    sets=Math.max(sets,n)
    for(let set=0;set<n;set++){
      const indices=new Uint16Array(4*count),values=new Float32Array(4*count)
      for(let i=0;i<count;i++){
        const row=selected[i]
        for(let j=0;j<4&&j+4*set<row.length;j++){
          const item=row[j+set*4]
          indices[4*i+j]=item[0];values[4*i+j]=item[1]
        }
      }
      g.setAttribute(set?'joints_'+set:'skinIndex',new BufferAttribute(indices,4))
      g.setAttribute(set?'weights_'+set:'skinWeight',new BufferAttribute(values,4))
    }
  }
  return {apply,face,get maximum(){return maximum},get sets(){return sets}}
}
