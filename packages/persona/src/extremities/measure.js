// Editor-specific measurements on the neutral rig. Attachment records map
// each sample back onto the posed joint or the original triangle edge.
import {Quaternion,Vector3} from 'three'
import {fingers,toes,digitControls} from './controls.js'
const point=(p,i)=>new Vector3().fromArray(p,3*i)
const definitions=new Map(digitControls.map(c=>[c.id,c]))
const cache=new WeakMap(),reports=new WeakMap()
const sideSuffix={left:'_l',right:'_r'}
const labels={Hands:['Thumb','Index','Middle','Ring','Little'],Feet:['Big toe','Second toe','Third toe','Fourth toe','Little toe']}
const project=(p,i,v)=>v.x*p[3*i]+v.y*p[3*i+1]+v.z*p[3*i+2]
export const digitNames=area=>area==='Hands'?fingers:toes
export const digitLabel=(area,id)=>labels[area][digitNames(area).indexOf(id)]
function rigParts(b){
  const {jointNames:names,anchor,offsets,weights,jointIds,topology}=b
  if(cache.has(anchor))return cache.get(anchor)
  const parts={}
  for(const [side,suffix] of Object.entries(sideSuffix)){
    const sign=side==='left'?1:-1
    const bone=stem=>names.indexOf(stem+suffix)
    for(const area of ['Hands','Feet']){
      const hand=area==='Hands',ids=digitNames(area)
      const digits=ids.map((id,index)=>{
        const numbers=hand?(index?[1,2,3]:[2,3]):[1,2]
        const chain=numbers.map(n=>bone(id+'_0'+n))
        return {id,chain,vertices:[],edges:[],label:labels[area][index]}
      })
      const which=names.map(name=>name.endsWith(suffix)?ids.indexOf(name.split('_')[0]):-1)
      const owner=new Int8Array(anchor.length/3).fill(-1),sum=new Float32Array(5),foot=[]
      for(let i=0;i<owner.length;i++){
        if(sign*anchor[3*i]<=0)continue
        if(hand?Math.abs(anchor[i*3])<.309:anchor[i*3+1]>.247)continue
        if(!hand&&anchor[i*3+1]<.12)foot.push(i)
        sum.fill(0)
        for(let j=offsets[i];j<offsets[i+1];j++){
          const d=which[jointIds[j]]
          if(d>=0)sum[d]+=weights[j]
        }
        for(let d=0;d<5;d++)if(sum[d]>.55){owner[i]=d;digits[d].vertices.push(i);break}
      }
      for(const [index,d] of digits.entries()){
        for(const i of d.vertices){
          for(let j=topology.offsets[i];j<topology.offsets[i+1];j++){
            const k=topology.neighbors[j]
            if(k>i&&owner[k]===index)d.edges.push(i,k)
          }
        }
      }
      const footEdges=[]
      if(!hand){
        const selected=new Set(foot)
        for(const i of foot)for(let j=topology.offsets[i];j<topology.offsets[i+1];j++){
          const k=topology.neighbors[j]
          if(i<k&&selected.has(k))footEdges.push(i,k)
        }
      }
      parts[area+side]={hand,side,area,sign,digits,foot,footEdges,root:bone(hand?'hand':'foot'),ball:hand?null:bone('ball')}
    }
  }
  cache.set(anchor,parts);return parts
}
// Use the same skin ownership at the web spaces for measurement and jewelry.
export function digitSurface(body,area,side,id){
  return rigParts(body)[area+side].digits.find(d=>d.id===id)
}

function sweep(edges,p,axis,plane,...directions){
  const result=directions.map(()=>({min:Infinity,max:-Infinity}))
  for(let i=0;i<edges.length;i+=2){
    const a=edges[i],b=edges[i+1],x=project(p,a,axis)-plane,y=project(p,b,axis)-plane
    if(x*y>0||Math.abs(x-y)<1e-10)continue
    const t=x/(x-y)
    for(let k=0;k<directions.length;k++){
      const v=directions[k],u=(1-t)*project(p,a,v)+t*project(p,b,v)
      const r=result[k]
      if(u<r.min){r.min=u;r.lo={a,b,t}}
      if(u>r.max){r.max=u;r.hi={a,b,t}}
    }
  }
  return result
}
const joint=i=>({joint:i}),vertex=i=>({a:i})

// Measure across the finger's own lateral axis in each neutral section.
// Bisect the hinge tangents at the PIP so resting flexion cannot turn a
// perpendicular width into a longer, oblique slice through the joint.
function measureFingerWidths(m,site,{id,chain,edges},metrics){
  const [base,pip,dip]=chain.map(i=>point(m.restJoints,i))
  const incoming=pip.clone().sub(base).normalize()
  const outgoing=dip.clone().sub(pip).normalize()
  const rotation=new Quaternion().fromArray(m.restRotations,4*chain[1]).normalize()
  const lateral=new Vector3(0,0,site.sign).applyQuaternion(rotation)
  function width(name,label,center,axis){
    const across=lateral.clone().addScaledVector(axis,-lateral.dot(axis))
    let mm=null,path=[]
    if(axis.lengthSq()&&across.lengthSq()>1e-10){
      const [r]=sweep(edges,m.restPositions,axis,center.dot(axis),across.normalize())
      if(r.lo&&r.hi&&r.max>r.min){
        mm=(r.max-r.min)*1000
        path=[r.lo,r.hi]
      }
    }
    metrics[name]={id:id+name,label,mm,path}
    return mm
  }
  const hinge=incoming.lengthSq()&&outgoing.lengthSq()?incoming.add(outgoing).normalize():new Vector3()
  const joint=width('PipWidth','PIP width',pip,hinge)
  const shaft=width('MidShaftWidth','shaft width',pip.clone().lerp(dip,.5),outgoing)
  return joint!=null&&shaft!=null?joint/shaft:null
}

function readDigit(m,site,d){
  const {id,chain,vertices,edges,label}=d
  const last=chain.at(-1),p=m.restPositions,j=m.restJoints
  const rot=new Quaternion().fromArray(m.restRotations,4*last).normalize()
  const axis=new Vector3(site.sign,0,0).applyQuaternion(rot)
  const across=new Vector3(0,0,site.sign).applyQuaternion(rot)
  const up=new Vector3(0,site.sign,0).applyQuaternion(rot)
  const at=project(j,last,axis)
  let tip=-1,end=-Infinity
  for(const i of vertices){
    const t=project(p,i,axis)
    if(t>end){end=t;tip=i}
  }
  const distal=end-at
  if(!(distal>0))throw Error(label+' has no measurable distal surface.')
  const segments=[]
  for(let i=1;i<chain.length;i++)segments.push(1000*point(j,chain[i]).distanceTo(point(j,chain[i-1])))
  segments.push(distal*1000)
  const widthPlane=at+distal*.5
  const section=sweep(edges,p,axis,widthPlane,across,up)
  const sizes=section.map(r=>Number.isFinite(r.max-r.min)&&r.max>r.min?r.max-r.min:null)
  const metrics={}
  function add(which,value,path){
    const key=id+which,c=definitions.get(key)
    metrics[which]={id:key,control:c,mm:value,path}
  }
  add('Length',segments.reduce((a,b)=>a+b),[...chain.map(joint),vertex(tip)])
  for(const [k,which] of ['Width','Depth'].entries()){
    const r=section[k]
    add(which,sizes[k]==null?null:sizes[k]*1000,r.lo?[r.lo,r.hi]:[])
  }
  const row={id,label,chain,tip,segments,metrics}
  if(site.hand&&chain.length===3)row.pipToShaft=measureFingerWidths(m,site,d,metrics)
  return row
}
export function sampleMetric(b,m,area,side,id){
  const s=rigParts(b)[area+side]
  const d=s.digits.find(x=>id.startsWith(x.id))
  if(d)return readDigit(m,s,d).metrics[id.slice(d.id.length)]
  return measureExtremity(b,m,area,side).overall.find(r=>r.id===id)
}
export function measureExtremity(b,m,area,side){
  const s=rigParts(b)[area+side]
  const {restPositions:p,restJoints:j}=m
  if(!reports.has(p))reports.set(p,new Map())
  const previous=reports.get(p),key=area+side
  if(previous.has(key))return previous.get(key)
  const rows=s.digits.map(d=>readDigit(m,s,d)),overall=[]
  const add=(id,label,mm,path)=>overall.push({id,label,control:definitions.get(id),mm,path})
  const span=(id,label,a,b)=>add(id,label,1000*point(j,a).distanceTo(point(j,b)),[joint(a),joint(b)])
  if(s.hand){
    const mid=rows[2]
    span('palmLength','Wrist to middle MCP',s.root,mid.chain[0])
    span('palmWidth','Index to little MCP',rows[1].chain[0],rows[4].chain[0])
    add('reach','Wrist to tip · chain',overall[0].mm+mid.metrics.Length.mm,[joint(s.root),...mid.metrics.Length.path])
  }else{
    const axis=point(j,s.ball).sub(point(j,s.root));axis.y=0;axis.normalize()
    const cross=new Vector3(axis.z,0,-axis.x)
    function projected(which,label,v){
      let lo=Infinity,hi=-Infinity,i,j
      for(const k of s.foot){
        const val=project(p,k,v)
        if(val<lo){lo=val;i=k}
        if(val>hi){hi=val;j=k}
      }
      add(which,label,1000*(hi-lo),[vertex(i),vertex(j)])
    }
    projected('footSpan','Heel to toe · axial',axis)
    projected('footWidth','Max width · axial',cross)
    const [section]=sweep(s.footEdges,p,axis,project(j,s.ball,axis),cross,new Vector3(0,1,0))
    add('forefootWidth','Width at ball',section.lo?1000*(section.max-section.min):null,section.lo?[section.lo,section.hi]:[])
    span('mtp','First to fifth MTP',rows[0].chain[0],rows[4].chain[0])
  }
  const result={area,side,rows,overall}
  previous.set(key,result)
  return result
}
export function markerPosition(m,sample){
  if(sample.joint!==undefined)return point(m.joints,sample.joint)
  const a=point(m.positions,sample.a)
  return sample.b===undefined?a:a.lerp(point(m.positions,sample.b),sample.t)
}
export function measurementCSV(b,m,{fingerWidths=false}={}){
  const extra=fingerWidths?',PIP width (mm),Mid-shaft width (mm),PIP to shaft ratio':''
  const lines=['Area,Side,Region,Metric,Millimetres,Control'+extra]
  const emit=(r,description,metric,item,row)=>{
    const cells=[r.area,r.side,description,metric,item.mm?.toFixed(4)??'',item.control?.id??'']
    if(fingerWidths)cells.push(row?.metrics.PipWidth?.mm?.toFixed(4),
      row?.metrics.MidShaftWidth?.mm?.toFixed(4),row?.pipToShaft?.toFixed(4))
    lines.push(cells.join(','))
  }
  for(const area of ['Hands','Feet'])for(const side of ['left','right']){
    const r=measureExtremity(b,m,area,side)
    for(const overall of r.overall)emit(r,'Overall',overall.label,overall)
    for(const row of r.rows){
      for(const name of ['Length','Width','Depth'])emit(r,row.label,name,row.metrics[name],name==='Width'?row:null)
      row.segments.forEach((mm,i)=>emit(r,row.label,'Segment '+(i+1),{mm}))
    }
  }
  return lines.join('\r\n')+'\r\n'
}
// Invert the local shape response on the actual body. There is no universal
// percentage-to-mm ratio. A guarded secant method avoids a long re-fit loop.
export function solveMeasurement(metric,goal,read,tolerance=.012){
  if(!Number.isFinite(goal)||goal<=0)throw Error('Enter a positive measurement in millimetres.')
  const c=metric.control
  if(!c)throw Error('This dimension is a readout.')
  const value=x=>{
    const y=read(x)
    if(!Number.isFinite(y))throw Error('No complete section at this setting.')
    return {x,mm:y}
  }
  let a=value(c.min),b=value(c.max)
  if(b.mm<a.mm)[a,b]=[b,a]
  const low=a.mm,high=b.mm
  let best=Math.abs(a.mm-goal)<Math.abs(b.mm-goal)?a:b
  for(let k=0;k<10&&Math.abs(best.mm-goal)>tolerance&&a.mm<goal&&goal<b.mm;k++){
    let t=(goal-a.mm)/(b.mm-a.mm)
    if(k>1&&(t<.05||t>.95))t=.5
    const sample=value(a.x+t*(b.x-a.x))
    if(Math.abs(sample.mm-goal)<Math.abs(best.mm-goal))best=sample
    if(sample.mm<goal)a=sample;else b=sample
    if(Math.abs(b.x-a.x)<.00001)break
  }
  return {control:c.id,value:best.x,mm:best.mm,min:low,max:high,limited:Math.abs(best.mm-goal)>tolerance}
}
