import {maskEdges,meshSpan,mix,refineEdge} from './geometry.js'

// Rows are anchored in calibrated camera metres, independent of viewport zoom.
// The two signed edge distances separate center drift from section thickness.
export function outlineRows(body,m,views){
  const rows=[]
  for(const view of views){
    if(!view.frameFor)continue
    view.sample(m)
    const frame=view.frameFor(m)
    if(!frame?.inside)continue
    const {placement:p,xy,point}=frame
    const joint=name=>point((frame.model??m).joints,body.jointNames.indexOf(name))
    const hip=mix(joint('thigh_l'),joint('thigh_r')),neck=joint('neck_01')
    const knee=mix(joint('calf_l'),joint('calf_r'))
    const leg=hip.y-knee.y,torso=neck.y-hip.y
    function add(region,axis,span,lo,hi){
      const row={view,region,axis,span,lo,hi}
      rows.push(row)
    }
    for(const span of view.spans){
      if(!/^(fore)?arm/.test(span.region))continue
      add(span.region.startsWith('arm')?'Upper arm':'Forearm',span.axis,span,span.lo,span.hi)
    }
    if(torso<.23||leg<.15)continue
    const side=view.angle==='Side'
    for(let i=side?-20:0;i<=44;i++){
      const t=i/40
      const {x,y}=i<0?mix(hip,knee,-t*1.15):mix(hip,neck,t)
      // Keep the hip-to-neck sampling index even when an earlier span is
      // missing. Independent fits can expose different sets of rows.
      const axis={x,y,nx:1,ny:0,station:i}
      const u=(x-p.x)/p.height,v=(y-p.y)/p.height-.5
      const edges=maskEdges({...axis,x:u,y:v},frame.inside)
      const span=meshSpan(axis,xy,frame.triangles??body.triangles)
      // Drag targets must have coordinates on the editable body.
      if(!span||[span.left,span.right].some(e=>e.a>=body.vertexCount||e.b>=body.vertexCount))continue
      const region=i<-9?'Upper thigh':i<5?'Seat':i<19?'Waist':i<32?'Chest':i<39?'Shoulder':'Neck'
      const target=(sign,edge)=>{
        if(!edges)return
        // A projected hand or a sleeve can hide the torso's actual edge.
        if(Math.abs(body.anchor[3*edge.a])>.238)return
        const guess=u+(sign<0?edges.lo:edges.hi)
        const d=(refineEdge(frame,guess,v,sign)-u)*p.height
        if(Math.abs(d-edge.d)>.042||span.width>.55)return
        return d
      }
      add(region,axis,span,target(-1,span.left),target(1,span.right))
    }
  }
  return rows
}

export function edgeSamples(rows){
  return rows.flatMap(row=>[-1,1].map(sign=>{
    const {view,axis,span,lo,hi,region}=row
    const edge=sign===1?span.right:span.left
    const goal=sign===1?hi:lo
    const at=d=>({x:axis.x+axis.nx*d,y:axis.y+axis.ny*d})
    const gap=goal==null?null:1000*sign*(edge.d-goal)
    return {view,axis,region,edge,sign,goal,gap,position:at(edge.d),target:goal==null?null:at(goal)}
  }))
}

// Follow the material edge while differentiating. Project along the edge's
// normal so vertical edits (e.g. lift) can also change a horizontal gap.
export function probeEdges(samples,model){
  const points=new Map()
  return samples.map(({view,edge,axis})=>{
    if(!points.has(view))points.set(view,{point:view.pointFor(model),positions:(view.poseFor?.(model)??model).positions})
    const {point,positions}=points.get(view)
    const a=point(positions,edge.a),b=point(positions,edge.b)
    const dx=b.x-a.x,dy=b.y-a.y,den=dy*axis.nx-dx*axis.ny
    const p=mix(a,b,edge.t)
    const offset=(p.x-axis.x)*axis.nx+(p.y-axis.y)*axis.ny
    const along=(p.y-axis.y)*axis.nx-(p.x-axis.x)*axis.ny
    const slope=Math.abs(den)<1e-6?0:(dx*axis.nx+dy*axis.ny)/den
    return offset-along*Math.max(-1,Math.min(1,slope))
  })
}
