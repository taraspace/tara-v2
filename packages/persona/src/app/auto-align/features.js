import {faceOutline} from './face-outline.js'
import {silhouette} from './silhouette.js'
import {estimateCamera} from './projection.js'
import {measureExtremity} from '../../extremities/measure.js'
import {Matrix4,Vector3} from 'three'
import {cameraForReference} from '../reference-camera.js'
import {register,section,maskEdges,meshSpan,mix} from './geometry.js'

// Pair MediaPipe indices with actual LOD0 landmarks. Left is the subject's
// left. On a profile only the near side and midline participate.
const bilateral=[
  [3896,263,33,1],[4009,362,133,1],[4050,386,159,.7],[7636,374,145,.7],
  [5117,336,107,.45],[5120,334,105,.5],[5118,300,70,.4],
  [11424,358,129,.85],[6135,291,61,1],[9921,454,234,.6],[5339,365,136,.4],
  [5542,377,148,.35]
]
const center=[[2935,6,.65],[17088,1,1],[17148,2,1],[2909,0,.8],[2905,13,.4],[12691,14,.4],
  [2879,17,.8],[16958,175,.45],[2977,152,1]]
function faceMarks(body,angle,{points,retry}){
  const rows=[]
  function add(id,index,weight){
    const photo=points[index]
    if(photo.confidence)rows.push({id,photo,weight})
  }
  for(const [id,l,r,w] of bilateral){
    if(angle!=='Front'&&[9921,5339,5542,4009].includes(id))continue
    if(angle!=='Right')add(id,retry?r:l,w)
    if(angle!=='Left')add(body.head.mirrorVertex(id),retry?l:r,w)
  }
  for(const [id,index,w] of center)add(id,index,w)
  return rows
}
const bones=[
  [11,'upperarm','uparm'],[13,'lowerarm','lowarm'],[15,'hand','wrist'],
  [23,'thigh','upleg'],[25,'calf','lowleg'],[27,'foot','foot']
]
function jointMarks(body,angle,{points},scope,model,sideSelection){
  const rows=[]
  // A back-view detector can label the shoulders as if facing the lens.
  const swap=angle!=='Side'&&(points[11].x<points[12].x)!==(angle==='Back')
  for(const [key,epic,mhr] of bones)for(const [i,side] of ['l','r'].entries()){
    const name=body.engine==='epic'?epic+'_'+side:side+'_'+mhr
    const id=body.jointNames.indexOf(name),photo=points[key+(swap?1-i:i)]
    if(id>=0&&photo.confidence>=.55)rows.push({id,key:key+i,photo,weight:photo.confidence})
  }
  // Shoulders alone allow a twist that puts the head beside the face.
  // Constrain the nose and visible lids in front/side views only.
  if(angle!=='Back'&&body.head&&points[0].confidence>.6){
    const add=(key,id,weight)=>{
      if(points[key].confidence>.6)rows.push({key,id,vertex:true,photo:points[key],weight})
    }
    add(0,17088,.85)
    add(2,4050,.45)
    if(angle==='Front')add(5,body.head.mirrorVertex(4050),.45)
  }
  if(scope==='feet'||scope==='hands'){
    const hands=scope==='hands'
    for(const [i,side] of ['left','right'].entries()){
      if(sideSelection!=='both'&&sideSelection!==side)continue
      const origin=rows.find(r=>r.key===(hands?15:27)+i)
      if(!origin)continue
      const report=measureExtremity(body,model,hands?'Hands':'Feet',side)
      const tips=hands?[[17,report.rows[4].tip],[19,report.rows[1].tip],[21,report.rows[0].tip]]:
        [[29,report.overall.find(r=>r.id==='footSpan').path[0].a],[31,report.rows[0].tip]]
      for(const [idx,id] of tips){
        const photo=points[idx+(swap?1-i:i)]
        if(photo.confidence>=.6)rows.push({id,photo,weight:photo.confidence,origin,side})
      }
    }
  }
  return rows
}
function projection(body,angle,camera,face,offset){
  const lens=cameraForReference()(angle,camera,1000,1000,1000,500,500)
  const matrix=new Matrix4().multiplyMatrices(lens.projectionMatrix,lens.matrixWorldInverse)
  const origin=new Vector3(),p=new Vector3(),head=body.jointNames.indexOf('head')
  return m=>{
    if(face){
      origin.fromArray(m.joints,3*head)
      origin.y+=.052;origin.z+=.024
    }else origin.copy(offset).negate()
    return (array,id)=>{
      p.fromArray(array,3*id).sub(origin).applyMatrix4(matrix)
      return {x:p.x/2,y:p.y/2}
    }
  }
}
function segments(rows,field){
  const map=new Map(rows.map(r=>[r.key,r[field]]))
  const pair=k=>map.has(k)&&map.has(k+1)?mix(map.get(k),map.get(k+1)):map.get(k)??map.get(k+1)
  const out={}
  function add(name,a,b,levels){
    if(!a||!b)return
    for(const t of levels)out[name+t]=section(a,b,t)
  }
  add('torso',pair(11),pair(23),[.18,.27,.36,.5,.61,.71,.84,.96,1.04])
  for(const k of [0,1]){
    add('arm'+k,map.get(11+k),map.get(13+k),[.42,.65])
    add('forearm'+k,map.get(13+k),map.get(15+k),[.32,.76])
    add('thigh'+k,map.get(23+k),map.get(25+k),[.32,.57,.88])
    add('calf'+k,map.get(25+k),map.get(27+k),[.34,.7])
  }
  return out
}

export function createView(ctx,pair,detection,portrait,scope){
  const {body}=ctx,{angle,key}=pair
  const face=portrait||['face','eyes','mouth'].includes(scope)
  const marks=face?faceMarks(body,angle==='Side'?'Left':angle,detection):
    jointMarks(body,angle,detection,scope,ctx.model,ctx.side||'both')
  const local=scope==='feet'||scope==='hands'
  if(local&&!marks.some(m=>m.origin))return
  if(face?marks.length<6:marks.filter(r=>!r.vertex&&!r.origin).length<4)return
  const item=pair.item()
  const projector=camera=>projection(body,angle,camera,portrait,ctx.stage.figure.group.position)
  let project=projector(item.camera),camera,frame,overlap
  const fittingBody=['both','body','pose','glutes'].includes(scope)
  // A side-on T-pose puts the upper arm along the optical axis. An
  // estimated elbow inside the shoulder is not a measured arm direction.
  if(fittingBody&&angle==='Side'){
    for(const i of [0,1]){
      const at=k=>marks.find(r=>r.key===k+i)?.photo
      const a=at(11),b=at(13)
      if(a&&b&&Math.hypot(a.x-b.x,a.y-b.y)*item.height>.16)continue
      // Keep a visible wrist as an endpoint. The elbow is ambiguous
      // along the line of sight, so exclude it from both objectives.
      const elbow=marks.findIndex(r=>r.key===13+i)
      if(elbow>=0)marks.splice(elbow,1)
    }
    if(marks.filter(r=>!r.vertex).length<4)return
  }
  const rowsFor=(m,point)=>marks.map(row=>({...row,model:point(face||row.vertex||row.origin?m.positions:m.joints,row.id)}))
  if(portrait&&['face','shape'].includes(scope)){
    const outline=faceOutline(body,angle,detection)
    if(outline){
      if(angle==='Front'){
        // Facial oval points describe apparent contours, not material
        // vertices. A fixed jaw vertex is rarely on that contour.
        for(const id of [9921,5339,5542]){
          for(const k of [id,body.head.mirrorVertex(id)]){
            const j=marks.findIndex(r=>r.id===k)
            if(j>=0)marks.splice(j,1)
          }
        }
      }else{
        // A profile can hide the brow tail and far nostril.
        for(const r of marks)if([5117,5118,5120,11424].includes(r.id)||
          [5117,5118,5120,11424].includes(body.head.mirrorVertex(r.id)))r.weight*=.2
      }
    }
    return {key,angle,marks,outline,rotation:item.rotation??0,spans:[],
      frame:item.camera?null:item.height*detection.ratio,pixels:detection.photo?.height,
      landmarks(m,camera){
        const point=(camera?projector(camera):project)(m)
        return {point,rows:rowsFor(m,point)}
      }}
  }
  // Outstretched arms should drive the pose, not shrink the photo.
  const align=rows=>register(face?rows:rows.filter(r=>!r.origin).map(r=>
    r.key>=13&&r.key<=16?{...r,weight:r.weight*.08}:r),portrait)
  function projected(m,point){
    const xy=new Float32Array(2*m.positions.length/3)
    for(let i=0;i<xy.length/2;i++){
      const {x,y}=point(m.positions,i)
      xy[2*i]=x;xy[2*i+1]=y
    }
    return xy
  }
  // Establish the common image frame once. Re-registering at every probe
  // lets an apparent improvement come from shrinking or moving the photo.
  function setFrame(placement){
    const {x,y,height}=placement
    frame={placement,transform:p=>({x:x+p.x*height,y:y+(p.y+.5)*height})}
  }
  function calibrate(m){
    if(!fittingBody)return
    camera=undefined;project=projector(item.camera)
    overlap=silhouette(detection,body.triangles)
    // A regional fit uses the existing registration, including the lens.
    if(scope==='glutes'){
      setFrame({x:item.x,y:item.y,height:item.height})
      return
    }
    const point=project(m)
    const estimate=align(rowsFor(m,point)).placement
    let placement=estimate
    if(overlap){
      const xy=projected(m,point)
      let best=overlap(xy,estimate)
      const saved={x:item.x,y:item.y,height:item.height}
      const current=overlap(xy,saved)
      if(current>=best-.002){placement=saved;best=current}
      // Compare lenses on the same mesh. Do not infer
      // perspective from a badly unmatched pose, a crop or a manual camera.
      if(!item.camera&&best>.65&&marks.some(r=>r.key===27||r.key===28)&&marks.some(r=>r.key===11||r.key===12)){
        const pivot=ctx.stage.figure.geometry.boundingBox.max.y/2
        const placements=new Map()
        const width=placement.height*detection.ratio
        camera=estimateCamera(width,pivot,lens=>{
          const candidate=projector(lens)(m)
          const rows=rowsFor(m,candidate),xy=projected(m,candidate)
          // Compare the saved placement and the least-squares placement
          // for each lens. An orthographic scale estimate can bias focal
          // length even when the original perspective fit was exact.
          function score({x,y,height}){
            let sum=0,weight=0
            for(const row of rows){
              const dx=(row.model.x-x)/height-row.photo.x
              const dy=(row.model.y-y)/height-.5-row.photo.y
              sum+=row.weight*(dx*dx+dy*dy)
              weight+=row.weight
            }
            // Outline alone can reward projecting a hand onto the face.
            return overlap(xy,{x,y,height})-Math.sqrt(sum/weight)
          }
          const fit=align(rows).placement
          const a=score(saved),b=score(fit)
          placements.set(lens,a>=b?saved:fit)
          return Math.max(a,b)
        })
        if(camera){
          project=projector(camera)
          placement=placements.get(camera)
        }
      }
    }
    setFrame(placement)
  }
  function score(m){
    return overlap?.(projected(m,project(m)),frame.placement)
  }
  let spans=[],rejected=[]
  function sample(m){
    spans=[];rejected=[]
    if(!detection.inside)return
    const point=project(m),rows=rowsFor(m,point)
    const {placement}=frame??align(rows)
    const src=segments(rows,'photo'),dst=segments(rows,'model')
    const xy=projected(m,point)
    for(const [id,line] of Object.entries(src)){
      if(!line||!dst[id])continue
      // Compare the same cross-section. The detector's hip centre and
      // the skeleton's hip socket need not be at the same height.
      const {x,y,height}=placement
      const axis=dst[id]
      const at={...axis,x:(axis.x-x)/height,y:(axis.y-y)/height-.5}
      if(Math.hypot(at.x-line.x,at.y-line.y)*height>.09)continue
      const edges=maskEdges(at,detection.inside)
      if(!edges)continue
      const span=meshSpan(dst[id],xy,body.triangles)
      if(!span||span.width<.024)continue
      if(body.engine==='epic'&&/^(fore)?arm/.test(id)){
        const accept=id.startsWith('arm')?['bicep','shoulders','elbow']:['forearm','wrist','elbow']
        if([span.left,span.right].some(edge=>!accept.some(k=>body.regions[k][edge.a]>.2))){
          rejected.push(id)
          continue
        }
      }
      const ratio=edges.width*placement.height/span.width
      // Skip merged limbs and major occlusions.
      if(ratio>.65&&ratio<1.42)spans.push({...span,axis,
        lo:edges.lo*height,hi:edges.hi*height,region:id})
    }
  }
  function measure(m,mode){
    const point=project(m),rows=rowsFor(m,point)
    const {placement,transform}=frame??align(rows)
    const residual=[]
    if(local){
      // Match vectors relative to the wrist or ankle. A misplaced elbow
      // should never be compensated for by bending the hand backwards.
      for(const {photo,model,origin} of rows)if(origin){
        const base=point(m.joints,origin.id)
        for(const axis of ['x','y'])residual.push(100*(model[axis]-base[axis]-
          (photo[axis]-origin.photo[axis])*placement.height))
      }
      return {residual,placement}
    }
    for(const {photo,model,weight,key} of rows){
      const p=transform(photo)
      const gain=Math.sqrt(weight)*(face?1000:mode==='pose'?100:20)
      // Smoothly downweight poor correspondences, particularly profile
      // landmarks by the hairline and joints hidden behind a sleeve.
      let dx=(model.x-p.x)*gain,dy=(model.y-p.y)*gain
      if(frame&&mode==='pose'){
        // The component along a limb is ambiguous with length and
        // foreshortening. Prefer observed direction for joint rotations.
        const parent=rows.find(r=>r.key===key-2)
        if(parent&&(key>=13&&key<=16||key>=25&&key<=28)){
          const a=transform(parent.photo)
          const len=Math.hypot(p.x-a.x,p.y-a.y)
          if(len>.08){
            const x=(p.x-a.x)/len,y=(p.y-a.y)/len
            // Subtract the parent's error so a displaced shoulder
            // cannot be corrected by flexing the elbow.
            const u=dx-(parent.model.x-a.x)*gain,v=dy-(parent.model.y-a.y)*gain
            const along=u*x+v*y
            dx=.25*dx+.75*(u-along*x)
            dy=.25*dy+.75*(v-along*y)
          }
        }
        // Pose landmarks approximate internal joints. Avoid twisting the
        // spine or head to explain small systematic detector offsets.
        const noise=key>=13&&key<=16?1.5:2.5
        const factor=1-.6*noise/Math.hypot(noise,dx,dy)
        dx*=factor;dy*=factor
      }
      const scale=face?7:mode==='body'?5:30
      const robust=Math.sqrt(2/(1+Math.sqrt(1+(dx*dx+dy*dy)/(scale*scale))))
      residual.push(dx*robust,dy*robust)
    }
    const edge=({a,b,t})=>mix(point(m.positions,a),point(m.positions,b),t)
    if(mode==='body'||mode==='pose')for(const {left,right,nx,ny,axis,lo,hi} of spans){
      const offset=p=>(p.x-axis.x)*nx+(p.y-axis.y)*ny
      const a=offset(edge(left))-lo,b=offset(edge(right))-hi
      // A joint moves both edges together. Shape also changes their
      // separation. Limit the influence of hair, sleeves and merged legs.
      const robust=d=>d*Math.sqrt(2/(1+Math.hypot(1,d/.02)))
      residual.push(robust((a+b)/2)*100)
      if(mode==='body')residual.push(robust(b-a)*80)
    }
    return {residual,placement}
  }
  function profileFrame(m,crop=detection.profile){
    if(!frame)return
    const point=project(m)
    return {...frame,point,xy:projected(m,point),inside:detection.inside,...crop}
  }
  const hipFrame=angle==='Side'&&detection.inside?m=>profileFrame(m,detection.hip??{}):null
  return {key,angle,calibrate,score,sample,measure,hipFrame,
    get rejected(){return rejected},get lens(){return camera??item.camera},
    frameFor:m=>profileFrame(m,detection.hip??{}),pointFor:projectModel=>project(projectModel),profileFrame:detection.profile?profileFrame:null,marks,get camera(){return camera},get spans(){return spans}}
}
