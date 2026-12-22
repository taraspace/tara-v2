// An optional compact last, in millimetres. Sections run from heel to toe.
// Keep only the measurements in the project. Rebuild the same topology for
// each foot, including the returns at the opening and the underside.
export function readShoe({sections,heel}={}){
  const within=(x,min,max)=>Number.isFinite(x)&&x>=min&&x<=max
  if(!Array.isArray(sections)||sections.length<3||sections.length>64)
    throw Error('Use 3–64 shoe sections from heel to toe.')
  let previous=-Infinity
  const rows=sections.map((row,i)=>{
    if(!Array.isArray(row)||![5,6].includes(row.length))throw Error('Use [z, half width, height, opening, sole bottom, optional centre] in mm.')
    const [z,w,h,gap,bottom,x=0]=row
    if(!within(z,-180,480)||z-previous<.5||!within(w,1,180)||!within(h,2,600)||
       !within(gap,0,w-.25)||!within(bottom,-180,-.5)||!within(x,-120,120))
      throw Error('Check shoe section '+(i+1)+' dimensions, opening and heel-to-toe order.')
    if((!i||i===sections.length-1)&&gap!==0)throw Error('Close the first and last shoe section at the centre.')
    previous=z
    return row.slice()
  })
  const shoe={sections:rows}
  if(heel!==undefined){
    const {from,to,bottom,taper=.75}=heel??{}
    if(!within(from,rows[0][0],rows.at(-1)[0])||!within(to,from+1,rows.at(-1)[0])||
       !within(bottom,-180,-1)||!within(taper,.08,1.25))
      throw Error('Check the heel span, bottom and taper.')
    shoe.heel={from,to,bottom,taper}
  }
  return shoe
}

// Monotone cubic interpolation keeps a flat sole flat and a closed toe
// closed. Do not let a tall neighbouring tongue invert a short opening.
function profile(sections){
  // Interpolate the fourth power of the opening fraction. Where the two
  // sides meet, this gives a rounded lip instead of a pinched V.
  const rows=sections.map(([z,w,h,gap,bottom,x=0])=>[z,w,h,(gap/w)**4,bottom,x])
  const slopes=rows.map((row,i)=>row.map((v,j)=>{
    const a=rows[i-1],b=rows[i+1]
    const left=a&&(v-a[j])/(row[0]-a[0]),right=b&&(b[j]-v)/(b[0]-row[0])
    return !a?right:!b?left:left*right>0?2*left*right/(left+right):0
  }))
  return z=>{
    const k=Math.min(rows.length-1,Math.max(1,1+rows.findLastIndex(row=>row[0]<z)))
    const a=rows[k-1],b=rows[k]
    const d=b[0]-a[0],t=Math.max(0,Math.min(1,(z-a[0])/d)),s=1-t
    const [,w,h,ratio,bottom,x]=a.map((v,j)=>v+(b[j]-v)*t*t*(3-2*t)+
      d*t*s*(s*slopes[k-1][j]-t*slopes[k][j]))
    return {z,w,h,gap:Math.max(0,ratio)**.25*w,bottom,x}
  }
}

// Duplicate vertices across sharp returns so normal averaging does not
// round over the cut edge. UV distances are in millimetres, like the last.
function part(region){
  const positions=[],indices=[],uv=[]
  function vertex(x,y,z,u,v){
    uv.push(u,v)
    positions.push(x,y,z)
    return positions.length/3-1
  }
  function face(a,b,c,reverse=false){indices.push(a,reverse?c:b,reverse?b:c)}
  function strip(previous,row,reverse=false){
    if(!previous)return
    for(let i=1;i<row.length;i++){
      face(previous[i-1],previous[i],row[i],reverse)
      face(previous[i-1],row[i],row[i-1],reverse)
    }
  }
  return {mesh:{region,positions,indices,uv},vertex,face,strip}
}

function upperPanel({x,z,w,h,gap},sign,lining){
  const wall=Math.min(1.65,(w-gap)*.55,h*.4)
  const width=w-gap-(lining?wall:0),height=h-(lining?wall:0)
  const points=[]
  let u=0
  for(let i=0;i<=12;i++){
    const a=i*Math.PI/24
    const p=[x+sign*(gap+width*Math.cos(a)),height*Math.sin(a),z]
    if(i)u+=Math.hypot(p[0]-points[i-1][0],p[1]-points[i-1][1])
    points.push([...p,u,z])
  }
  return points
}

function addUpper(rows,upper,lining){
  const shared=new Map()
  for(const sign of [1,-1]){
    let outer,inner,lip
    for(const [i,row] of rows.entries()){
      const panel=upperPanel(row,sign,false),inside=upperPanel(row,sign,true)
      // Seat the lining inside the toe and heel caps as well as the sides.
      // Coplanar caps flicker when the fabric is lit on both faces.
      if(!i||i===rows.length-1){
        const step=rows[i?i-1:i+1].z-row.z
        const inset=Math.sign(step)*Math.min(1.5,Math.abs(step)*.35)
        for(const point of inside)point[2]+=inset
      }
      // Smooth the centre line of the vamp. Keep a sharp, independent
      // return where the left and right sides of the opening diverge.
      function vertices(target,points,key){
        const middle=points.at(-1)[3]
        const ids=points.map(([x,y,z,u,v],j)=>j===points.length-1&&shared.has(key)?
          shared.get(key):target.vertex(x,y,z,sign*(middle-u),v))
        if(!row.gap)shared.set(key,ids.at(-1))
        return ids
      }
      const next=vertices(upper,panel,2*i),back=vertices(lining,inside,2*i+1)
      upper.strip(outer,next,sign<0)
      lining.strip(inner,back,sign>0)
      outer=next;inner=back
      if(row.gap||rows[i-1]?.gap||rows[i+1]?.gap){
        const rim=[upper.vertex(...panel.at(-1)),upper.vertex(...inside.at(-1))]
        if(i&&(row.gap||rows[i-1].gap))upper.strip(lip,rim,sign<0)
        lip=rim
      }else lip=null
      if(i===0||i===rows.length-1){
        const reverse=(i===0)===(sign>0)
        for(const [target,path,flip] of [[upper,panel,reverse],[lining,inside,!reverse]]){
          const centre=target.vertex(row.x,0,path[0][2],row.x,0)
          const end=path.map(([x,y,z])=>target.vertex(x,y,z,x,y))
          for(let j=1;j<end.length;j++)target.face(centre,end[j-1],end[j],flip)
        }
      }
    }
  }
}

function addSole(rows,sole,lining){
  let previous
  for(const [i,{z,w,x,bottom}] of rows.entries()){
    const left=x-w,right=x+w
    // Separate top, sidewall and tread normals at the welt.
    const path=[[right,0],[left,0],[left,bottom],[right,bottom],[right,0]]
    const next=[]
    for(let j=0;j<4;j++){
      const target=j===0?lining:sole
      const edge=path.slice(j,j+2).map(([a,b])=>target.vertex(a,b,z,j%2?b:a,z))
      target.strip(previous?.[j],edge)
      next.push(edge)
    }
    previous=next
    if(!i||i===rows.length-1){
      const end=path.slice(0,4).map(([a,b])=>sole.vertex(a,b,z,a,b))
      sole.face(end[0],end[1],end[2],!i)
      sole.face(end[0],end[2],end[3],!i)
    }
  }
}

function addHeel({from,to,bottom,taper},at,heel){
  const centre=(from+to)/2,middle=at(centre),radius=(to-from)/2
  const ring=(scale,top)=>{
    const points=[]
    for(let i=0;i<=32;i++){
      const a=i*Math.PI/16
      const row=at(centre+Math.sin(a)*radius)
      const x=row.x+row.w*.94*Math.cos(a)
      points.push([middle.x+(x-middle.x)*scale,top?row.bottom+.3:bottom,centre+(row.z-centre)*scale])
    }
    return points
  }
  const seat=ring(1,true),tip=ring(taper,false)
  if(seat.some(([,y])=>y<=bottom))throw Error('Place the heel bottom below the sole at its seat.')
  const side=path=>path.map(([x,y,z],i)=>heel.vertex(x,y,z,i*radius*Math.PI/16,y))
  heel.strip(side(seat),side(tip))
  const c=heel.vertex(middle.x,bottom,centre,middle.x,centre)
  const end=tip.map(([x,y,z])=>heel.vertex(x,y,z,x,z))
  for(let i=1;i<end.length;i++)heel.face(c,end[i-1],end[i])
}

export function shoeParts(shoe){
  const at=profile(shoe.sections),rows=[at(shoe.sections[0][0])]
  for(let i=1;i<shoe.sections.length;i++){
    const a=shoe.sections[i-1][0],z=shoe.sections[i][0]
    const steps=Math.max(1,Math.min(12,Math.ceil((z-a)/4)))
    for(let k=1;k<=steps;k++)rows.push(at(k===steps?z:a+(z-a)*k/steps))
  }
  const upper=part('upper'),lining=part('lining'),sole=part('sole')
  addUpper(rows,upper,lining)
  addSole(rows,sole,lining)
  const parts=[upper.mesh,lining.mesh,sole.mesh]
  if(shoe.heel){
    const heel=part('heel')
    addHeel(shoe.heel,at,heel)
    parts.push(heel.mesh)
  }
  return parts
}
