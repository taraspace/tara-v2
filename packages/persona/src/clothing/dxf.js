// Minimal ASCII DXF interchange for sewn patterns. Parser coordinates stay in
// file units; dxfToPattern converts them to millimetres and flips Y for the
// drafting plane. Unsupported records are ignored rather than rejecting a file.
const TAU=Math.PI*2
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y)
const finite=n=>Number.isFinite(n)
const number=value=>{const n=Number(value);return finite(n)?n:undefined}
const layerOf=record=>record.pairs.find(([code])=>code===8)?.[1]||'0'
const firstNumber=(record,code,fallback=0)=>number(record.pairs.find(([c])=>c===code)?.[1])??fallback
const values=(record,code)=>record.pairs.filter(([c])=>c===code).map(([,v])=>number(v)).filter(finite)

function coordinates(record,xCode,yCode){
  const points=[]
  let point
  for(const [code,value] of record.pairs){
    if(code===xCode){point={x:number(value),y:0};points.push(point)}
    else if(code===yCode&&point)point.y=number(value)
    else if(code===42&&point)point.bulge=number(value)||0
  }
  return points.filter(p=>finite(p.x)&&finite(p.y))
}

function arcPoints(center,radius,start,sweep,closed=false){
  const steps=Math.max(2,Math.ceil(Math.abs(sweep)/(Math.PI/12)))
  const points=[]
  for(let i=0;i<=steps;i++){
    if(closed&&i===steps)break
    const a=start+sweep*i/steps
    points.push({x:center.x+radius*Math.cos(a),y:center.y+radius*Math.sin(a)})
  }
  return points
}

// A bulge is tan(included angle / 4). Positive angles run counter-clockwise.
function bulgePoints(a,b,bulge){
  const dx=b.x-a.x,dy=b.y-a.y,chord=Math.hypot(dx,dy)
  if(!chord||!finite(bulge)||Math.abs(bulge)<1e-12)return [a,b]
  const sweep=4*Math.atan(bulge)
  const mx=(a.x+b.x)/2,my=(a.y+b.y)/2
  const offset=chord*(1-bulge*bulge)/(4*bulge)
  const center={x:mx-dy/chord*offset,y:my+dx/chord*offset}
  const radius=distance(a,center)
  return arcPoints(center,radius,Math.atan2(a.y-center.y,a.x-center.x),sweep)
}

function polylinePoints(vertices,closed){
  if(!vertices.length)return []
  if(vertices.length===1)return [{x:vertices[0].x,y:vertices[0].y}]
  const points=[]
  const count=closed?vertices.length:vertices.length-1
  for(let i=0;i<count;i++){
    const a=vertices[i],b=vertices[(i+1)%vertices.length]
    const segment=a.bulge?bulgePoints(a,b,a.bulge):[a,b]
    for(let j=0;j<segment.length-1;j++)points.push({x:segment[j].x,y:segment[j].y})
  }
  if(!closed){const p=vertices.at(-1);points.push({x:p.x,y:p.y})}
  return points
}

function catmullRom(points,closed){
  if(points.length<3)return points.map(p=>({x:p.x,y:p.y}))
  const result=[],spans=closed?points.length:points.length-1
  const steps=Math.max(4,Math.ceil(48/spans))
  const at=i=>closed?points[(i+points.length)%points.length]:points[Math.max(0,Math.min(points.length-1,i))]
  for(let i=0;i<spans;i++){
    const p0=at(i-1),p1=at(i),p2=at(i+1),p3=at(i+2)
    for(let j=0;j<steps;j++){
      const t=j/steps,t2=t*t,t3=t2*t
      result.push({
        x:.5*((2*p1.x)+(-p0.x+p2.x)*t+(2*p0.x-5*p1.x+4*p2.x-p3.x)*t2+(-p0.x+3*p1.x-3*p2.x+p3.x)*t3),
        y:.5*((2*p1.y)+(-p0.y+p2.y)*t+(2*p0.y-5*p1.y+4*p2.y-p3.y)*t2+(-p0.y+3*p1.y-3*p2.y+p3.y)*t3)
      })
    }
  }
  if(!closed)result.push({...points.at(-1)})
  return result
}

function splinePoints(control,fit,degree,knots,weights,closed){
  if(control.length<2)return catmullRom(fit,closed)
  const n=control.length-1,p=Math.min(Math.max(1,degree||3),n)
  const expected=n+p+2
  let kv=knots.length===expected?[...knots]:Array.from({length:expected},(_,i)=>i<=p?0:i>=n+1?n-p+1:i-p)
  // Non-finite or decreasing knot vectors cannot be evaluated reliably.
  if(kv.some((v,i)=>!finite(v)||(i&&v<kv[i-1])))kv=Array.from({length:expected},(_,i)=>i<=p?0:i>=n+1?n-p+1:i-p)
  const weighted=control.map((point,i)=>({x:point.x,y:point.y,w:weights[i]??1}))
  const low=kv[p],high=kv[n+1]
  if(!(high>low))return catmullRom(fit.length?fit:control,closed)
  const steps=Math.min(128,Math.max(24,control.length*8)),result=[]
  for(let sample=0;sample<=steps;sample++){
    if(closed&&sample===steps)break
    const t=low+(high-low)*sample/steps
    let span=n
    for(let i=p;i<=n;i++)if(t>=kv[i]&&t<kv[i+1]){span=i;break}
    const d=Array.from({length:p+1},(_,j)=>{
      const point=weighted[span-p+j]
      return {x:point.x*point.w,y:point.y*point.w,w:point.w}
    })
    for(let r=1;r<=p;r++)for(let j=p;j>=r;j--){
      const i=span-p+j,denominator=kv[i+p-r+1]-kv[i]
      const a=denominator?(t-kv[i])/denominator:0
      d[j]={x:(1-a)*d[j-1].x+a*d[j].x,y:(1-a)*d[j-1].y+a*d[j].y,w:(1-a)*d[j-1].w+a*d[j].w}
    }
    const point=d[p]
    if(point.w&&finite(point.x)&&finite(point.y))result.push({x:point.x/point.w,y:point.y/point.w})
  }
  return result.length>1?result:catmullRom(fit.length?fit:control,closed)
}

function readEntity(record){
  const layer=layerOf(record),type=record.type
  if(type==='LINE'){
    const start={x:firstNumber(record,10),y:firstNumber(record,20)},end={x:firstNumber(record,11),y:firstNumber(record,21)}
    return {type,layer,start,end,points:[start,end],closed:false}
  }
  if(type==='LWPOLYLINE'){
    const vertices=coordinates(record,10,20),closed=!!(firstNumber(record,70)&1)
    return {type,layer,vertices,points:polylinePoints(vertices,closed),closed}
  }
  if(type==='ARC'){
    const center={x:firstNumber(record,10),y:firstNumber(record,20)},radius=firstNumber(record,40)
    const startAngle=firstNumber(record,50),endAngle=firstNumber(record,51)
    let sweep=(endAngle-startAngle)*Math.PI/180
    while(sweep<0)sweep+=TAU
    if(Math.abs(sweep)<1e-12)sweep=TAU
    const closed=Math.abs(sweep-TAU)<1e-9
    return {type,layer,center,radius,startAngle,endAngle,points:radius>0?arcPoints(center,radius,startAngle*Math.PI/180,sweep,closed):[],closed}
  }
  if(type==='CIRCLE'){
    const center={x:firstNumber(record,10),y:firstNumber(record,20)},radius=firstNumber(record,40)
    return {type,layer,center,radius,points:radius>0?arcPoints(center,radius,0,TAU,true):[],closed:true}
  }
  if(type==='SPLINE'){
    const controlPoints=coordinates(record,10,20),fitPoints=coordinates(record,11,21)
    const degree=Math.max(1,Math.round(firstNumber(record,71,3))),closed=!!(firstNumber(record,70)&1)
    const knots=values(record,40),weights=values(record,41)
    return {type,layer,controlPoints,fitPoints,degree,knots,weights,closed,points:splinePoints(controlPoints,fitPoints,degree,knots,weights,closed)}
  }
  return null
}

/** Parse ASCII DXF sections and supported ENTITIES. Coordinates are file units. */
export function parseDXF(text){
  if(typeof text!=='string')throw new TypeError('DXF input must be ASCII text.')
  const lines=text.replace(/^\uFEFF/,'').split(/\r\n|\n|\r/),pairs=[]
  for(let i=0;i+1<lines.length;i+=2){
    const code=Number.parseInt(lines[i].trim(),10)
    if(Number.isInteger(code))pairs.push([code,lines[i+1].trim()])
  }
  let section='',pendingSection=false,header='',units=1,record=null
  const records=[],tableRecords=[],layers=new Set()
  const flush=()=>{
    if(!record)return
    if(section==='ENTITIES')records.push(record)
    else if(section==='TABLES')tableRecords.push(record)
    record=null
  }
  for(const [code,value] of pairs){
    if(code===0){
      flush()
      if(value==='SECTION'){pendingSection=true;section='';continue}
      if(value==='ENDSEC'){section='';pendingSection=false;header='';continue}
      if(section==='ENTITIES'||section==='TABLES')record={type:value.toUpperCase(),pairs:[]}
      continue
    }
    if(pendingSection&&code===2){section=value.toUpperCase();pendingSection=false;continue}
    if(section==='HEADER'){
      if(code===9)header=value
      else if(header==='$INSUNITS'&&code===70)units=number(value)??units
    }
    if(record)record.pairs.push([code,value])
  }
  flush()
  for(const record of tableRecords)if(record.type==='LAYER'){
    const name=record.pairs.find(([code])=>code===2)?.[1]
    if(name)layers.add(name)
  }
  const entities=[]
  for(let i=0;i<records.length;i++){
    const record=records[i]
    if(record.type==='POLYLINE'){
      const vertices=[]
      let j=i+1
      for(;j<records.length&&records[j].type!=='SEQEND';j++){
        if(records[j].type==='VERTEX'){
          const vertex=coordinates(records[j],10,20)[0]
          if(vertex)vertices.push(vertex)
        }
      }
      i=Math.min(j,records.length-1)
      const closed=!!(firstNumber(record,70)&1),layer=layerOf(record)
      layers.add(layer)
      entities.push({type:'POLYLINE',layer,vertices,points:polylinePoints(vertices,closed),closed})
      continue
    }
    if(record.type==='VERTEX'){
      const point=coordinates(record,10,20)[0]
      if(point){const layer=layerOf(record);layers.add(layer);entities.push({type:'VERTEX',layer,...point,points:[point],closed:false})}
      continue
    }
    if(record.type==='SEQEND')continue
    const entity=readEntity(record)
    if(entity){layers.add(entity.layer);entities.push(entity)}
  }
  let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity
  for(const entity of entities)for(const point of entity.points||[]){
    if(!finite(point.x)||!finite(point.y))continue
    minX=Math.min(minX,point.x);minY=Math.min(minY,point.y)
    maxX=Math.max(maxX,point.x);maxY=Math.max(maxY,point.y)
  }
  const bounds=finite(minX)?{minX,minY,maxX,maxY,width:maxX-minX,height:maxY-minY}:null
  // INSUNITS 0/unspecified and unknown values use millimetres by convention.
  const unitScales={1:25.4,2:304.8,4:1,5:10,6:1000}
  return {entities,layers:[...layers],unitsMm:unitScales[units]??1,bounds}
}

function layerRole(name){
  const value=String(name||'').toUpperCase().replace(/[^A-Z0-9]+/g,'')
  if(/^(1|PERIMETER|BOUNDARY|OUTLINE|OUTER|CUT|CUTTING|PATTERN|PIECE|CONTOUR|EXTERIOR)/.test(value)||value.startsWith('PANEL'))return 'perimeter'
  if(/(INTERNAL|GRAIN|NOTCH|MARK|DRILL|SEAM|STITCH|ANNOT|TEXT|LABEL|DART|PUNCH|REFERENCE|GUIDE)/.test(value)||value==='2')return 'internal'
  return 'other'
}

function cleanLoop(points){
  const result=[]
  for(const point of points){
    if(!finite(point.x)||!finite(point.y))continue
    if(!result.length||distance(result.at(-1),point)>1e-7)result.push(point)
  }
  if(result.length>1&&distance(result[0],result.at(-1))<=1e-7)result.pop()
  return result
}

function chainLoops(paths,tolerance){
  const used=new Set(),loops=[]
  for(let i=0;i<paths.length;i++){
    if(used.has(i))continue
    used.add(i)
    let points=paths[i].points.map(p=>({...p}))
    while(distance(points[0],points.at(-1))>tolerance){
      let best=-1,reverse=false,error=tolerance
      for(let j=0;j<paths.length;j++){
        if(used.has(j))continue
        const candidate=paths[j].points,last=points.at(-1)
        const forward=distance(last,candidate[0]),backward=distance(last,candidate.at(-1))
        if(forward<error){best=j;reverse=false;error=forward}
        if(backward<error){best=j;reverse=true;error=backward}
      }
      if(best<0)break
      used.add(best)
      const next=reverse?[...paths[best].points].reverse():paths[best].points
      points=points.concat(next.slice(1).map(p=>({...p})))
    }
    if(distance(points[0],points.at(-1))<=tolerance)loops.push({points,layer:paths[i].layer})
  }
  return loops
}

function panelPoints(points){
  // The sewn-pattern schema requires 0.1 mm between adjacent vertices.
  const result=[]
  for(const point of cleanLoop(points))if(!result.length||distance(result.at(-1),point)>=.100001)result.push(point)
  while(result.length>2&&distance(result[0],result.at(-1))<.100001)result.pop()
  return result
}

/** Convert closed DXF outlines to Humanoit's millimetre, +Y-down pattern model. */
export function dxfToPattern(text,{name,spacing=30,mmScale}={}){
  const parsed=parseDXF(text),scale=finite(mmScale)&&mmScale>0?mmScale:parsed.unitsMm
  const hasPerimeter=parsed.entities.some(entity=>layerRole(entity.layer)==='perimeter')
  const candidates=parsed.entities.filter(entity=>{
    const role=layerRole(entity.layer)
    return hasPerimeter?role==='perimeter':role!=='internal'
  })
  const closed=[],open=[],tolerance=.05
  for(const entity of candidates){
    let points=(entity.points||[]).map(p=>{
      const x=p.x*scale,y=-p.y*scale
      return {x:x===0?0:x,y:y===0?0:y}
    })
    points=cleanLoop(points)
    if(points.length<2)continue
    const isClosed=entity.closed||distance(points[0],points.at(-1))<=tolerance
    if(isClosed&&points.length>=3)closed.push({points,layer:entity.layer})
    else if(!isClosed)open.push({points,layer:entity.layer})
  }
  const loops=closed.concat(chainLoops(open,tolerance)),panels=[]
  for(const loop of loops){
    const points=panelPoints(loop.points)
    if(points.length<3)continue
    if(points.length>256)throw new Error('A DXF panel exceeds the 256-point pattern limit.')
    const id=`panel-${panels.length+1}`
    panels.push({id,name:`Panel ${panels.length+1}`,placement:'front',points})
  }
  if(!panels.length)throw new Error('DXF contains no closed pattern panels.')
  if(panels.length>64)throw new Error('DXF contains more than 64 pattern panels.')
  return {kind:'custom',name:name||'DXF import',panels,seams:[],pins:[],spacing:finite(spacing)?Math.max(5,Math.min(100,spacing)):30}
}

function sampleEdge(panel,edge,t){
  const a=panel.points[edge],b=panel.points[(edge+1)%panel.points.length]
  if(!finite(a.cx)||!finite(a.cy))return {x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t}
  const s=1-t
  return {x:s*s*a.x+2*s*t*a.cx+t*t*b.x,y:s*s*a.y+2*s*t*a.cy+t*t*b.y}
}

function curveSteps(panel,edge){
  const a=panel.points[edge],b=panel.points[(edge+1)%panel.points.length]
  if(!finite(a.cx)||!finite(a.cy))return 1
  return Math.max(6,Math.min(24,Math.ceil((distance(a,{x:a.cx,y:a.cy})+distance({x:a.cx,y:a.cy},b))/12)))
}

function flattenPanel(panel){
  const points=[]
  for(let edge=0;edge<panel.points.length;edge++){
    const steps=curveSteps(panel,edge)
    for(let i=0;i<steps;i++)points.push(sampleEdge(panel,edge,i/steps))
  }
  return points
}

function seamPoints(pattern,span){
  const panel=pattern.panels.find(p=>p.id===span?.panel)
  if(!panel||!Number.isInteger(span.edge)||span.edge<0||span.edge>=panel.points.length)return null
  const start=span.start??0,end=span.end??1,steps=curveSteps(panel,span.edge),points=[]
  for(let i=0;i<=steps;i++)points.push(sampleEdge(panel,span.edge,start+(end-start)*i/steps))
  return points
}

/** Emit an mm ASCII DXF. Pattern +Y-down is converted back to DXF +Y-up. */
export function patternToDXF(pattern){
  if(!Array.isArray(pattern?.panels)||!pattern.panels.length)throw new Error('A pattern needs panels to export.')
  const lines=[]
  const pair=(code,value)=>lines.push(String(code),String(value))
  const format=n=>{const value=Math.abs(n)<5e-10?0:Number(n.toFixed(6));return String(value)}
  const polyline=(points,layer,closed)=>{
    if(!points||points.length<(closed?3:2))return
    pair(0,'LWPOLYLINE');pair(8,layer);pair(90,points.length);pair(70,closed?1:0)
    for(const point of points){pair(10,format(point.x));pair(20,format(-point.y))}
  }
  pair(0,'SECTION');pair(2,'HEADER');pair(9,'$ACADVER');pair(1,'AC1015');pair(9,'$INSUNITS');pair(70,4);pair(0,'ENDSEC')
  pair(0,'SECTION');pair(2,'TABLES');pair(0,'TABLE');pair(2,'LAYER');pair(70,2)
  for(const layer of ['PERIMETER','SEAM']){pair(0,'LAYER');pair(2,layer);pair(70,0);pair(62,7);pair(6,'CONTINUOUS')}
  pair(0,'ENDTAB');pair(0,'ENDSEC')
  pair(0,'SECTION');pair(2,'ENTITIES')
  for(const panel of pattern.panels)polyline(flattenPanel(panel),'PERIMETER',true)
  for(const seam of pattern.seams||[])for(const span of [seam.a,seam.b]){
    const points=seamPoints(pattern,span)
    if(points)polyline(points,'SEAM',false)
  }
  pair(0,'ENDSEC');pair(0,'EOF')
  return lines.join('\n')+'\n'
}
