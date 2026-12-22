// Cylindrical attachment frames for sewn-pattern panels. Joint and output
// positions are metres, Y-up. Draft coordinates and radius/circumference
// values are millimetres unless an explicit *M / *Mm property says otherwise.
const TAU=2*Math.PI
const regions=['arm-left','arm-right','leg-left','leg-right','neck','torso-front','torso-back','free']
const regionSet=new Set(regions)
const jointPairs={
  'arm-left':['upperarm_l','hand_l'],'arm-right':['upperarm_r','hand_r'],
  'leg-left':['thigh_l','foot_l'],'leg-right':['thigh_r','foot_r'],
  neck:['neck_01','head'],
  // Torso draft Y runs down from the neck towards the pelvis.
  'torso-front':['neck_01','pelvis'],'torso-back':['neck_01','pelvis']
}
const fallbackRadius={arm:50,leg:85,neck:58,torso:150,free:0}
const kindOf=region=>region.startsWith('arm-')?'arm':region.startsWith('leg-')?'leg':region.startsWith('torso-')?'torso':region

const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2]
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]]
const length=a=>Math.hypot(a[0],a[1],a[2])
const sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]]
const project=(a,n)=>{const d=dot(a,n);return [a[0]-d*n[0],a[1]-d*n[1],a[2]-d*n[2]]}
const finite=n=>Number.isFinite(n)

function requireRegion(region){
  if(!regionSet.has(region))throw new Error(`Unknown panel attachment region "${region}". Expected one of: ${regions.join(', ')}.`)
  return region
}
function vector(value,label){
  const v=Array.isArray(value)||ArrayBuffer.isView(value)?[value[0],value[1],value[2]]:
    value&&typeof value==='object'?[value.x,value.y,value.z]:[]
  if(v.length!==3||!v.every(finite))throw new Error(`${label} must contain three finite coordinates.`)
  return v
}
function unit(value,label){
  const v=vector(value,label),n=length(v)
  if(!(n>1e-8))throw new Error(`${label} is degenerate; its endpoints must be separated.`)
  return v.map(x=>x/n)
}
function joint(body,frame,name,region){
  if(!Array.isArray(body?.jointNames))throw new Error(`Cannot place ${region}: body.jointNames must be an array.`)
  const id=body.jointNames.indexOf(name)
  if(id<0)throw new Error(`Cannot place ${region}: missing required joint "${name}".`)
  const joints=frame?.joints
  if(!joints||typeof joints.length!=='number'||joints.length<3*id+3)
    throw new Error(`Cannot place ${region}: frame.joints does not contain "${name}".`)
  return vector([joints[3*id],joints[3*id+1],joints[3*id+2]],`Joint "${name}"`)
}
function rawAxis(body,frame,region){
  requireRegion(region)
  if(region==='free')return {origin:[0,0,0],end:[0,0,0],direction:[0,1,0],length:0,joints:null}
  const names=jointPairs[region],origin=joint(body,frame,names[0],region),end=joint(body,frame,names[1],region)
  const delta=sub(end,origin),axisLength=length(delta)
  if(!(axisLength>1e-7))throw new Error(`Cannot place ${region}: degenerate axis; joints "${names[0]}" and "${names[1]}" coincide.`)
  return {origin,end,direction:delta.map(x=>x/axisLength),length:axisLength,joints:{start:names[0],end:names[1]}}
}

// X points towards the body's front at angle zero, Y follows the limb, and
// Z completes a right-handed basis. `up` is the closest usable perpendicular
// to world Y; it falls back to the front reference for a vertical limb.
function frameBasis(direction){
  const y=unit(direction,'Limb axis')
  let x=project([0,0,1],y)
  if(length(x)<1e-8)x=project([1,0,0],y)
  if(length(x)<1e-8)x=project([0,1,0],y)
  x=unit(x,'Limb cross-section')
  const z=unit(cross(x,y),'Limb cross-section')
  let up=project([0,1,0],y)
  up=length(up)<1e-8?x.slice():up.map(v=>v/length(up))
  return {basis:{x,y:y.slice(),z},up}
}

function explicitRadius(value){
  if(finite(value)&&value>0)return value
  if(!value||typeof value!=='object')return null
  const pairs=[['radiusMm',1],['radius',1],['radiusM',1000],
    ['circumferenceMm',1/TAU],['circumference',1/TAU],['circumferenceM',1000/TAU]]
  for(const [key,scale] of pairs)if(finite(value[key])&&value[key]*scale>0)return value[key]*scale
  return null
}
function sampleCircumference(sample,positions){
  const direct=explicitRadius(sample)
  if(direct!==null)return direct*TAU
  if(!sample)return null
  const source=sample.points??sample.positions??sample
  const unitScale=sample.units==='mm'?.001:sample.units==='cm'?.01:1
  const points=[]
  const push=p=>{if(p?.every?.(finite))points.push(p)}
  if((Array.isArray(source)||ArrayBuffer.isView(source))&&finite(source[0])){
    if(source.length%3)throw new Error('A flat limb sample must contain XYZ triples.')
    for(let i=0;i<source.length;i+=3)push([source[i]*unitScale,source[i+1]*unitScale,source[i+2]*unitScale])
  }else if(Array.isArray(source))for(const row of source){
    if(Array.isArray(row)||ArrayBuffer.isView(row)){
      // Humanoit tape samples are [vertexA,vertexB,vertexC,weightA,weightB,weightC].
      if(positions&&row.length>=6&&[row[0],row[1],row[2]].every(Number.isInteger)){
        const [a,b,c,u,v,w]=row
        if([a,b,c].every(i=>i>=0&&3*i+2<positions.length)&&[u,v,w].every(finite)){
          push([0,1,2].map(k=positions[3*a+k]*u+positions[3*b+k]*v+positions[3*c+k]*w))
        }
      }else if(row.length>=3)push([row[0]*unitScale,row[1]*unitScale,row[2]*unitScale])
    }else if(row&&typeof row==='object')push([row.x*unitScale,row.y*unitScale,row.z*unitScale])
  }
  if(points.length<3)return null
  let sum=0
  for(let i=1;i<points.length;i++)sum+=length(sub(points[i],points[i-1]))
  const close=length(sub(points[0],points.at(-1)))
  if(close>1e-9)sum+=close
  return sum>0?sum*1000:null // millimetres around the sampled ring
}

const contourNames={
  arm:['upper arm','biceps','bicep','forearm','wrist'],
  leg:['thigh','calf','ankle'],neck:['neck'],torso:['chest','bust','waist','hip']
}
const compact=name=>String(name??'').toLowerCase().replace(/[^a-z0-9]/g,'')
function contourRadius(body,frame,kind){
  const contours=body?.contours
  if(!Array.isArray(contours))return null
  for(const wanted of contourNames[kind]??[]){
    const key=compact(wanted)
    for(const [id,def] of contours.entries()){
      const name=compact(def?.name)
      if(name!==key&&!name.startsWith(key))continue
      if(def?.type&&def.type!=='Circumference')continue
      const sample=frame?.samples?.[id]??frame?.samples?.[def.name]
      const circumference=sampleCircumference(sample,frame?.positions)
      if(circumference!==null)return circumference/TAU
      // Body measurements are stored in centimetres at this boundary.
      const value=frame?.values?.[id]
      if(finite(value)&&value>0&&(!def?.type||def.type==='Circumference'))return value*10/TAU
    }
  }
  return null
}

const maskNames={
  'arm-left':['arm-left','bicep_l','upperarm_l','forearm_l','arm_l','arms'],
  'arm-right':['arm-right','bicep_r','upperarm_r','forearm_r','arm_r','arms'],
  'leg-left':['leg-left','thigh_l','calf_l','leg_l','legs'],
  'leg-right':['leg-right','thigh_r','calf_r','leg_r','legs'],
  neck:['neck','neck_01'],'torso-front':['torso-front','torso','chest'],'torso-back':['torso-back','torso','chest']
}
function percentile(values,fraction){
  values.sort((a,b)=>a-b)
  const at=(values.length-1)*fraction,i=Math.floor(at),t=at-i
  return values[i]*(1-t)+values[Math.min(i+1,values.length-1)]*t
}
function surfaceRadius(body,frame,region){
  const positions=frame?.positions,masks=body?.regions
  if(!positions||!masks||typeof positions.length!=='number')return null
  let axis
  try{axis=rawAxis(body,frame,region)}catch{return null}
  const side=region.endsWith('-left')?1:region.endsWith('-right')?-1:0
  for(const name of maskNames[region]??[]){
    const entry=masks[name],mask=entry?.weights??entry
    const direct=explicitRadius(entry)
    if(direct!==null)return direct
    if(!mask||typeof mask.length!=='number')continue
    const radii=[],n=Math.min(mask.length,Math.floor(positions.length/3))
    for(let i=0;i<n;i++){
      if(!(mask[i]>.2))continue
      const p=[positions[3*i],positions[3*i+1],positions[3*i+2]]
      if(!p.every(finite))continue
      // Shared arm/leg masks need a cheap anatomical-side partition.
      if(side&&(name==='arms'||name==='legs')&&p[0]*side<0)continue
      const delta=sub(p,axis.origin),along=dot(delta,axis.direction),t=along/(axis.length||1)
      if(t<.06||t>.86)continue
      const radial=Math.hypot(delta[0]-along*axis.direction[0],delta[1]-along*axis.direction[1],delta[2]-along*axis.direction[2])
      if(finite(radial)&&radial>0)radii.push(radial)
    }
    // A high percentile approximates the skin envelope without allowing one
    // isolated vertex to determine the whole garment cylinder.
    if(radii.length>=4){const radius=percentile(radii,.9)*1000;if(radius>1&&radius<1000)return radius}
  }
  return null
}

/** Estimate a limb's skin radius in millimetres. Measured rings and region
 * masks take precedence; otherwise a stature-scaled anthropometric fallback is
 * used. `frame.stature` is centimetres and defaults to 170. */
export function estimateLimbRadius(body,frame,region){
  requireRegion(region)
  const kind=kindOf(region)
  const direct=explicitRadius(body?.regions?.[region])??explicitRadius(frame?.samples?.[region])
  if(direct!==null)return direct
  const named=sampleCircumference(frame?.samples?.[region],frame?.positions)
  if(named!==null)return named/TAU
  const measured=contourRadius(body,frame,kind)
  if(measured!==null)return measured
  const surface=surfaceRadius(body,frame,region)
  if(surface!==null)return surface
  const stature=finite(frame?.stature)&&frame.stature>0?frame.stature:170
  return fallbackRadius[kind]*stature/170
}

/** Build a cylindrical attachment frame for one panel region. Radius and
 * circumference are millimetres; origin/end are metres and direction/basis
 * are unit vectors. */
export function limbAxes(body,frame,region){
  requireRegion(region)
  if(region==='free')return {
    region,origin:[0,0,0],end:[0,0,0],direction:[0,1,0],up:[0,0,1],
    basis:{x:[1,0,0],y:[0,1,0],z:[0,0,1]},length:0,lengthMm:0,joints:null,
    radius:0,radiusMm:0,radiusM:0,circumference:0,circumferenceMm:0,circumferenceM:0
  }
  const axis=rawAxis(body,frame,region),{basis,up}=frameBasis(axis.direction)
  const radius=estimateLimbRadius(body,frame,region),circumference=TAU*radius
  return {...axis,basis,up,lengthMm:axis.length*1000,
    radius,radiusMm:radius,radiusM:radius*.001,
    circumference,circumferenceMm:circumference,circumferenceM:circumference*.001}
}

function resolveAxes(axes,region){
  const value=axes?.origin?axes:axes instanceof Map?axes.get(region):axes?.[region]
  if(value)return value
  if(region==='free')return limbAxes(null,null,'free')
  throw new Error(`Missing axes for ${region}. Call limbAxes(body, frame, "${region}") first.`)
}
function pointReader(points,label){
  if(!points)throw new Error(`${label} are required.`)
  if(ArrayBuffer.isView(points)||(Array.isArray(points)&&finite(points[0]))){
    if(points.length%2)throw new Error(`${label} must contain flat XY pairs in millimetres.`)
    return {length:points.length/2,at(i){const x=points[2*i],y=points[2*i+1];if(!finite(x)||!finite(y))throw new Error(`${label}[${i}] must be finite.`);return [x,y]}}
  }
  if(!Array.isArray(points))throw new Error(`${label} must be an array or a flat typed array.`)
  return {length:points.length,at(i){
    const p=points[i],v=Array.isArray(p)||ArrayBuffer.isView(p)?[p[0],p[1]]:[p?.x,p?.y]
    if(!v.every(finite))throw new Error(`${label}[${i}] must contain finite x/y draft coordinates.`)
    return v
  }}
}
function numberOption(value,fallback,label){
  const n=value??fallback
  if(!finite(n))throw new Error(`${label} must be finite.`)
  return n
}

/** Map draft mesh points onto a limb cylinder. `opts.points` accepts the
 * tessellated {x,y} points (or flat XY array); panel.points is the fallback.
 * Options: centerX/originY, scale/scaleX/scaleY, radiusMm, offsetMm, startMm,
 * phase (radians), angleDeg, flipX and flipY. The `free` region stays planar. */
export function wrapPanelOnLimb(panel,region,axes,opts={}){
  requireRegion(region)
  if(!panel||typeof panel!=='object')throw new Error('A pattern panel is required.')
  const frame=resolveAxes(axes,region),origin=vector(frame.origin,`${region} axis origin`)
  const direction=unit(frame.direction,`${region} axis`)
  let basis
  if(frame.basis){
    basis={x:unit(frame.basis.x,`${region} basis.x`),z:unit(frame.basis.z,`${region} basis.z`)}
    if(Math.abs(dot(basis.x,direction))>1e-4||Math.abs(dot(basis.z,direction))>1e-4||Math.abs(dot(basis.x,basis.z))>1e-4)
      throw new Error(`${region} basis.x/basis.z must be orthogonal to each other and to the axis.`)
  }else basis=frameBasis(direction).basis
  const source=opts.points??panel.meshPoints??panel.points,points=pointReader(source,'Panel mesh points')
  const outline=pointReader(panel.points??source,'Panel outline')
  let minX=Infinity,maxX=-Infinity,minY=Infinity
  for(let i=0;i<outline.length;i++){
    const [x,y]=outline.at(i);minX=Math.min(minX,x);maxX=Math.max(maxX,x);minY=Math.min(minY,y)
  }
  if(!outline.length&&!finite(opts.centerX)&&!finite(panel.layout?.x))throw new Error('Panel centerX is required for an empty outline.')
  const centerX=numberOption(opts.centerX??panel.layout?.x,(minX+maxX)/2,'Panel centerX')
  const originY=numberOption(opts.originY??panel.layout?.y,minY,'Panel originY')
  const scale=numberOption(opts.scale,1,'Panel scale')
  const scaleX=numberOption(opts.scaleX,scale,'Panel scaleX')*(opts.flipX?-1:1)
  const scaleY=numberOption(opts.scaleY,scale,'Panel scaleY')*(opts.flipY?-1:1)
  const offsetMm=numberOption(opts.offsetMm??opts.offset,0,'Radial offsetMm')
  const startMm=numberOption(opts.startMm??opts.start,0,'Axis startMm')
  const back=region==='torso-back'?Math.PI:0
  const phase=back+numberOption(opts.phase??opts.angle,0,'Wrap phase')+numberOption(opts.angleDeg,0,'Wrap angleDeg')*Math.PI/180
  const radiusMm=region==='free'?0:numberOption(opts.radiusMm??frame.radiusMm??frame.radius,
    finite(frame.radiusM)?frame.radiusM*1000:finite(frame.circumferenceMm??frame.circumference)?(frame.circumferenceMm??frame.circumference)/TAU:NaN,'Limb radiusMm')
  if(region!=='free'&&!(radiusMm>0))throw new Error(`Cannot wrap ${region}: limb radius must be greater than zero millimetres.`)
  if(region!=='free'&&!(radiusMm+offsetMm>0))throw new Error(`Cannot wrap ${region}: radius plus offsetMm must be greater than zero.`)
  const positions=new Float32Array(points.length*3)
  for(let i=0;i<points.length;i++){
    const [x,y]=points.at(i),dx=(x-centerX)*scaleX,dy=(y-originY)*scaleY
    let px,py,pz
    if(region==='free'){
      const across=dx*.001,down=(startMm+dy)*.001,lift=offsetMm*.001
      px=origin[0]+basis.x[0]*across-direction[0]*down+basis.z[0]*lift
      py=origin[1]+basis.x[1]*across-direction[1]*down+basis.z[1]*lift
      pz=origin[2]+basis.x[2]*across-direction[2]*down+basis.z[2]*lift
    }else{
      const angle=phase+dx/radiusMm,along=(startMm+dy)*.001,r=(radiusMm+offsetMm)*.001
      const c=Math.cos(angle)*r,s=Math.sin(angle)*r
      px=origin[0]+direction[0]*along+basis.x[0]*c+basis.z[0]*s
      py=origin[1]+direction[1]*along+basis.x[1]*c+basis.z[1]*s
      pz=origin[2]+direction[2]*along+basis.x[2]*c+basis.z[2]*s
    }
    positions[3*i]=px;positions[3*i+1]=py;positions[3*i+2]=pz
  }
  return {positions,axes:frame}
}
