import {N,stride} from './curves.js'
import {refinementRows,staggerEnd} from './lock-refine.js'

// Imported grooms subsample the original fibers. Cascade groups children by
// guide, so its stable key is (child ordinal, guide), not the draw order.
export function fiberKey(base,count,i){
  if(base.fibers)return Math.floor(i*base.links.length/count)
  if(base.cut!=='cascade')return i
  const n=base.src.length/stride,g=Math.floor(i*n/count)
  return (i-Math.ceil(g*count/n))*n+g
}

// One sparse cut list per groom. The editor's checkpoints hold prior states.
// Positions are in original guide sample units, even after repeated cuts.
export function commitTrim(groom,hits){
  let edit=groom.edits.find(e=>e.op==='Scissors')
  if(!edit)groom.edits.push(edit={op:'Scissors',cuts:[]})
  const ends=new Map()
  for(let i=0;i<edit.cuts.length;i+=2)ends.set(edit.cuts[i],edit.cuts[i+1])
  for(const [key,t] of hits)ends.set(key,Math.min(ends.get(key)??N-1,t))
  edit.cuts=[]
  for(const [key,t] of ends)edit.cuts.push(key,t)
}

// Work on the source groom before styling, contact and the user's scissors.
// This makes a change of cut height reversible and keeps every strand's root,
// brush selection and guide motion attached to the same follicle.
export function cutBounds(asset){
  let lowest=Infinity,root=Infinity
  for(let i=1;i<asset.fibers.length;i+=3){
    const y=asset.fibers[i]
    if(i%stride===1)root=Math.min(root,y)
    lowest=Math.min(lowest,y)
  }
  return {min:Math.max(500,Math.floor(lowest*1000)),max:Math.floor(root*1000)-1}
}

export function cutSource(asset,groom){
  const {src,fibers,links,follicleIds}=asset
  if(groom.endHeight==null)return {src,fibers}
  const paths=fibers.slice(),guides=src.slice()
  const {max}=cutBounds(asset)
  for(let i=0;i<links.length;i++){
    const p=i*stride,g=links[i]*stride
    const u=(Math.imul(follicleIds[i],2654435761)>>>0)/4294967296
    const y=Math.min(max,groom.endHeight+(u*2-1)*(groom.tipVariation||0))*.001
    for(let j=1;j<N;j++){
      const b=p+j*3+1
      if(paths[b]>=y)continue
      const a=paths[b-3],end=j-1+(a-y)/(a-paths[b])
      shorten(paths,p,end)
      // Guides are actual representatives. Match their path before trimming
      // so each one inherits exactly the variation of its source follicle.
      if(fibers[p]===src[g]&&fibers[p+1]===src[g+1]&&fibers[p+2]===src[g+2]&&
        src.subarray(g,g+stride).every((v,k)=>fibers[p+k]===v)){
        guides.set(paths.subarray(p,p+stride),g)
      }
      break
    }
  }
  return {src:guides,fibers:paths}
}

// Trim fitted paths, including shoulder bends. Retain every original knot
// before the cut and distribute spare samples along the retained segments.
// A shortened fiber must also sample only the retained part of guide motion.
export function trimFibers(base,fibers,groom){
  const edit=groom.edits.find(e=>e.op==='Scissors')
  const stagger=[]
  for(const row of refinementRows(groom)||[])if(row[3])stagger[row[0]]=row[3]
  if(!edit&&!stagger.length)return
  const ends=new Map(),{out,ids}=fibers
  if(edit)for(let i=0;i<edit.cuts.length;i+=2)ends.set(edit.cuts[i],edit.cuts[i+1])
  const times=fibers.times=new Float32Array(ids.length*N)
  for(let i=0;i<ids.length;i++){
    const key=fiberKey(base,ids.length,i),p=i*stride,mm=stagger[ids[i]]
    let end=ends.get(key)??N-1
    if(mm)end=Math.min(end,staggerEnd(out,p,N,key,mm))
    if(end===N-1){
      for(let j=0;j<N;j++)times[i*N+j]=j
      continue
    }
    shorten(out,p,end,times,fibers.widths)
  }
}

function shorten(out,p,end,times,widths){
  // Walk backwards so source points are still available for interpolation.
  const segments=Math.ceil(end),start=p/3
  for(let j=N-1;j>=0;j--){
    const k=Math.min(segments-1,Math.floor(j*segments/(N-1)))
    const lo=Math.ceil(k*(N-1)/segments),hi=Math.ceil((k+1)*(N-1)/segments)
    const f=(j-lo)/(hi-lo)*Math.min(1,end-k)
    if(times)times[start+j]=k+f
    if(widths){
      const a=start+k
      widths[start+j]=Math.round(widths[a]*(1-f)+widths[a+1]*f)
    }
    for(let d=0;d<3;d++){
      const a=p+k*3+d
      out[p+j*3+d]=out[a]+(out[a+3]-out[a])*f
    }
  }
}
