// A pressed skirt has a ridge and a return at every pleat. All three layers
// of a return remain triangles in the simulated surface, including the hem.
import {bindTacks} from './pattern-tacks.js'
import {seamTable} from './pattern-weld.js'
import {seatPleats} from './seated-pleats.js'
import {panelSpacing,sampleEdge} from './pattern.js'
import {sections,waistHeight,attachAnchors} from './pattern-fit.js'

const clamp=(x,a,b)=>Math.min(b,Math.max(a,x))
const smooth=t=>{t=clamp(t,0,1);return t*t*(3-2*t)}
const lerp=(a,b,f)=>a+(b-a)*f
const mix=(p,q,t)=>({x:lerp(p.x,q.x,t),y:lerp(p.y,q.y,t)})
// Unfolded and projected distances within a single repeated unit. A negative
// change of projected distance folds the material back behind the outer face.
const flat=[0,.215,.404,.613,.804,1]
const knife=[0,.305,.58,.375,.64,1]
const height=[.7,.88,1,0,.34,.7]
// A return consumes fabric on both its inward and outward runs.
const foldedLength=1+2*(knife[2]-knife[3])

function along(panel,a,b,t){
  return t<=.5?sampleEdge(panel,a,t*2):sampleEdge(panel,b,t*2-1)
}
function sample(panel,t,f){
  const left=along(panel,4,5,1-t),right=along(panel,1,2,t)
  const upper=sampleEdge(panel,0,f),lower=sampleEdge(panel,3,1-f)
  const top=mix(panel.points[0],panel.points[1],f)
  const bottom=mix(panel.points[4],panel.points[3],f)
  const side=mix(left,right,f),straight=mix(top,bottom,t),cut=mix(upper,lower,t)
  return {x:side.x+cut.x-straight.x,y:side.y+cut.y-straight.y}
}
function joins(pattern,chains){
  const {connect,seams,seamPairs}=seamTable(pattern)
  function range(s){
    const chain=chains.get(s.panel)[s.edge]
    const start=Math.round((s.start??0)*(chain.length-1)),end=Math.round((s.end??1)*(chain.length-1))
    return {steps:Math.abs(end-start),at:t=>chain[Math.round(lerp(start,end,t))]}
  }
  for(const [index,s] of pattern.seams.entries()){
    const a=range(s.a),b=range(s.b),n=Math.max(1,a.steps,b.steps)
    for(let i=0;i<=n;i++)connect(index,a.at(i/n),b.at(i/n))
  }
  return {seams,seamPairs}
}

// Fold creases fix the columns. Side seams and the seated solve need a
// common row count, so honor the most demanding panel on the shared grid.
export function pleatGrid(pattern){
  const count=clamp(Math.round(pattern.pleats.count*.5),4,16)
  const rows=Math.max(4,...pattern.panels.map(panel=>{
    const p=panel.points
    return Math.ceil(Math.abs(p[3].y-p[0].y)/panelSpacing(pattern,panel)/2)
  }))
  return {count,rows,cols:5*count}
}

export function pleatedMesh(pattern,{body,frame,item,layer=0}){
  const pleats=pattern.pleats,{count,rows,cols}=pleatGrid(pattern)
  const depth=clamp(pleats.depth,3,45)*.001
  const waist=waistHeight(frame),size=clamp((frame?.stature||170)/170,.65,1.45)
  const {offset=3,ease=0,length=100,autoSize=true}=item?.regions?.whole?.fit??{}
  const sy=(autoSize?size:1)*.001*length/100
  const seated=frame?.seated&&frame.restPositions&&body?.jointNames
  const extra=.001*(offset+2+layer*2.5)
  const originFrame=seated?{...frame,positions:frame.restPositions}:frame
  const cutWaist=seated?waistHeight(originFrame):waist
  const {at}=sections(body,originFrame,cutWaist,extra)
  const width=cols+1
  if(width*(rows*2+1)*pattern.panels.length>64000)throw Error('Increase particle spacing for this cut.')
  const positions=[],indices=[],groups=[],panelIds=[],rest=[],uv=[],grain=[],pins=new Set(),elastic=[],pinnedElastic=new Set(),creases=[]
  const chains=new Map(),vertices=new Map()
  const tackPoints=(pattern.tacks??[]).flatMap(({a,b})=>[a,b])
  for(const [index,panel] of pattern.panels.entries()){
    const start=indices.length,base=positions.length/3,back=panel.placement==='back',sign=back?-1:1
    const rot=(panel.rotation||0)*Math.PI/180,cs=Math.cos(rot),sn=Math.sin(rot)
    const origin=sample(panel,0,.5),points=[],edge=Array.from({length:6},()=>[])
    const id=(j,i)=>base+j*width+i
    const mirrored=panel.points[0].x>panel.points[1].x
    const hem=Array.from({length:width},(_,i)=>sample(panel,1,(Math.floor(i/5)+flat[i%5])/count))
    for(let j=0;j<=rows*2;j++){
      const t=j/(rows*2),open=smooth((t-.065)/.86)
      const left=along(panel,4,5,1-t),right=along(panel,1,2,t)
      const mid=(right.x+left.x)*.5-origin.x
      const half=Math.abs(right.x-left.x)*.5
      const v=Math.min(1,t*2),control=pattern.block==='knife'?238:243
      const baseHalf=lerp(lerp(180,control,v),lerp(control,250,v),v)
      const waistEase=clamp((half-baseHalf)*.002/Math.PI,-.012,.25)*(1-smooth(t*2))
      const flare=Math.max(0,half-250)*.00041*(autoSize?size:1)/foldedLength
      const spread=smooth(t*2)*.0015+ease*.00122
      let arc=0
      for(let i=0;i<=cols;i++){
        const col=i%5,fold=Math.floor(i/5)
        const f=(fold+flat[col])/count
        const p=sample(panel,t,f)
        points.push(p)
        const dy=(p.y-origin.y)*sy
        const projected=(fold+lerp(flat[col],knife[col],open))/count
        const edgeShift=(p.x-lerp(left.x,right.x,f))/Math.max(1,2*half)
        const u=clamp((mirrored?1-projected:projected)+edgeShift,0,1)
        const angle=(u-.5)*Math.PI
        const h=cutWaist-Math.min(.203*size,dy)
        const pos=at(h,u,Number(back))
        // Hang the skirt from the hip envelope. The inner crease has room
        // to fold back towards the body without crossing it at the seat.
        const d=depth*open
        // Start at the pattern grain and hemline. A sideways sweep or lift
        // here would become part of NeDO's rest shape even after settling.
        const radius=waistEase+(flare+spread)*smooth(t*1.7)+d*height[col]
        const x=pos.x+radius*Math.sin(angle)+mid*.001
        const z=pos.z+sign*radius*Math.cos(angle)
        const y=cutWaist-dy
        positions.push(cs*x+sn*z+(panel.offsetX||0)*.001,y+(panel.offsetY||0)*.001,cs*z-sn*x+(panel.offsetZ||0)*.001)
        if(i){
          const k=positions.length-3
          arc+=Math.hypot(positions[k]-positions[k-3],positions[k+1]-positions[k-2],positions[k+2]-positions[k-1])
        }
        rest.push(arc,-dy);uv.push(arc,Math.max(0,(hem[i].y-p.y)*sy));panelIds.push(index)
        const k=id(j,i)
        if(j===0)edge[0].push(k)
        if(i===cols)for(const g of j===rows?[1,2]:[j<rows?1:2])edge[g].push(k)
        if(j===rows*2)edge[3].push(k)
        if(i===0)for(const g of j===rows?[4,5]:[j<rows?5:4])edge[g].push(k)
        if(j>0){
          if(col===2||col===3)creases.push([k-width,k])
          if(i>0){
            const a=k-width-1,b=k-width,c=k-1
            if(back!==mirrored)indices.push(a,b,c,c,b,k)
            else indices.push(a,c,b,c,k,b)
          }
        }
      }
      for(let i=0;i<=cols;i++)rest[2*id(j,i)]-=arc*.5
    }
    // Arc length measured from the left seam varies across rows. Using it
    // as the warp coordinate shears the yarn farther and farther to the
    // right. Follow the same ends down each pleat, gauged at the lower hip.
    const gauge=Math.round(rows*1.5)
    for(let j=0;j<=rows*2;j++){
      const opened=smooth((j/(2*rows)-.065)/.86)
      for(let i=0;i<=cols;i++){
        grain.push(uv[2*id(gauge,i)],i,opened*Math.min(depth/.028,1))
      }
    }
    for(const k of [3,4,5])edge[k].reverse()
    chains.set(panel.id,edge)
    for(const [k,q] of panel.points.entries()){
      const line=edge[k]
      if(q.pin)for(const v of line)pins.add(v)
      if(q.elastic?.enabled){
        if(q.pin)pinnedElastic.add(q.elastic)
        for(let t=1;t<line.length;t++)elastic.push([line[t-1],line[t],q.elastic])
      }
    }
    function closest(pin){
      let nearest=0,best=Infinity
      for(const [k,p] of points.entries()){
        const d=(p.x-pin.x)**2+(p.y-pin.y)**2
        if(d<best){best=d;nearest=k}
      }
      return base+nearest
    }
    for(const p of pattern.pins)if(p.panel===panel.id)pins.add(closest(p))
    for(const p of tackPoints)if(p.panel===panel.id)vertices.set(p,closest(p))
    groups.push({id:panel.id,start,count:indices.length-start,grain:panel.grain||0})
  }
  const rest2d=Float32Array.from(rest)
  const mesh={positions:Float32Array.from(positions),rest2d,rest:rest2d,uv:Float32Array.from(uv),indices:Uint32Array.from(indices),
    pleats,rowWidth:width,grain:Float32Array.from(grain),creases,...joins(pattern,chains),pins:[...pins],pinnedElastic,elastic,panelIds:Uint16Array.from(panelIds),groups}
  bindTacks(pattern,mesh,vertices)
  if(seated)seatPleats(mesh,body,frame,{width,rows:2*rows+1,waist,at:sections(body,frame,waist,extra).at,size,depth,heights:height,panels:pattern.panels})
  mesh.anchors=attachAnchors(mesh,body,frame)
  return mesh
}
