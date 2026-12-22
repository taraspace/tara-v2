// One row per edited guide: guide ID, signed gather %, bend smoothing %,
// maximum stagger in millimetres. A selection is never part of the recipe.
export const refinementRows=groom=>groom.edits?.find(e=>e.op==='Refine')?.locks

export function validRefinement(rows,count){
  if(!Array.isArray(rows)||!rows.length||rows.length>count)return false
  const seen=new Set()
  for(const row of rows){
    if(!Array.isArray(row)||row.length!==4)return false
    for(const v of row)if(!Number.isInteger(v))return false
    const [id,gather,bend,tip]=row
    if(seen.has(id)||id<0||id>=count||Math.abs(gather)>100||bend<0||bend>100||tip<0||tip>30)return false
    seen.add(id)
  }
  return true
}

// Null leaves a mixed field alone. Copy changed rows so an undo checkpoint
// can still refer to the previous edit. Reset removes the last empty edit.
export function setRefinement(groom,ids,values){
  if(!(ids.size??ids.length))return
  const edits=groom.edits,index=edits.findIndex(e=>e.op==='Refine')
  const rows=new Map(edits[index]?.locks.map(row=>[row[0],row]))
  for(const id of ids){
    const prev=rows.get(id)
    const next=values.map((v,i)=>v??prev?.[i+1]??0)
    if(next.some(Boolean))rows.set(id,[id,...next])
    else rows.delete(id)
  }
  const locks=Array.from(rows.values()).sort((a,b)=>a[0]-b[0])
  if(locks.length)edits[index<0?edits.length:index]={op:'Refine',locks}
  else if(index>=0)edits.splice(index,1)
}

function distance(out,k){
  const x=out[k]-out[k-3],y=out[k+1]-out[k-2],z=out[k+2]-out[k-1]
  return Math.sqrt(x*x+y*y+z*z)
}

// Move across the guide, never along its tangent. A short wisp and a long
// follower need not end at the same height, even when fully gathered.
function gatherStrand(out,start,guide,base,stride,gather){
  let arc=0,step=distance(out,start+3)
  const weight=gather*(gather>0?.0085:.006)
  for(let j=3;j<stride;j+=3){
    const k=start+j,g=base+j,next=j===stride-3?g:g+3
    // Measure the original span before moving either endpoint.
    arc+=step
    if(j<stride-3)step=distance(out,k+3)
    const x=guide[next]-guide[g-3],y=guide[next+1]-guide[g-2],z=guide[next+2]-guide[g-1]
    const axis=x*x+y*y+z*z
    if(axis<1e-15)continue
    const a=guide[g]-out[k],b=guide[g+1]-out[k+1],c=guide[g+2]-out[k+2]
    const dot=(a*x+b*y+c*z)/axis
    const dx=a-x*dot,dy=b-y*dot,dz=c-z*dot
    // Limit the shift at widely spaced roots or a very distant guide.
    const u=Math.min(1,j/(.35*stride))
    const r=weight*u*u*(3-2*u)*Math.min(1,Math.min(.015,.25*arc)/Math.sqrt(dx*dx+dy*dy+dz*dz+1e-16))
    out[k]+=r*dx;out[k+1]+=r*dy;out[k+2]+=r*dz
  }
}

// Length-weighted neighbours preserve straight sections with uneven
// sampling. Give sharp corners most of the correction and pin both ends.
function softenStrand(out,start,stride,bend,scratch){
  for(let pass=0;pass<2;pass++){
    scratch.set(out.subarray(start,start+stride))
    let b=distance(scratch,3)
    for(let j=3;j<stride-3;j+=3){
      const a=b
      b=distance(scratch,j+3)
      if(a*b<1e-14)continue
      let dot=0
      for(let k=j;k<j+3;k++)dot+=(scratch[k]-scratch[k-3])*(scratch[k+3]-scratch[k])
      const weight=bend*.01*(.07+.44*Math.min(1,1-dot/(a*b)))
      for(let k=j;k<j+3;k++){
        const target=(b*scratch[k-3]+a*scratch[k+3])/(a+b)
        out[start+k]+=(target-scratch[k])*weight
      }
    }
  }
}

export function refineFollowers(out,ids,guide,rows,stride){
  const byGuide=[]
  for(const row of rows)byGuide[row[0]]=row
  const scratch=new Float32Array(stride)
  for(let i=0;i<ids.length;i++){
    const id=ids[i],row=byGuide[id]
    if(!row)continue
    if(row[1])gatherStrand(out,i*stride,guide,id*stride,stride,row[1])
    if(row[2])softenStrand(out,i*stride,stride,row[2],scratch)
  }
}

// Walk back along the settled strand, keyed by its original scissors ID.
// Keep at least 80% of short hairs. The caller retains the earlier of a
// scissor cut and this station so a stronger effect can never regrow a cut.
export function staggerEnd(out,start,n,key,mm){
  let length=0
  for(let j=1;j<n;j++)length+=distance(out,start+3*j)
  const u=(Math.imul(key+1,2654435761)>>>0)/4294967296
  let remaining=Math.min(mm*.001,.2*length)*u
  for(let j=n-1;j>0&&remaining>0;j--){
    const step=distance(out,start+3*j)
    if(step>=remaining)return j-remaining/step
    remaining-=step
  }
  return n-1
}
