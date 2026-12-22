// Import a .zmod block as editable 2D pattern pieces. The user can arrange
// the pieces and sew any open edges after import.
import {attachmentPoints} from './pattern-tacks.js'
import {createGarment} from './wardrobe.js'
import {validatePattern} from './pattern.js'
import {fields,fieldList,extractRecord,physicalRecord,physicalPreview} from './wardrobe-zfab.js'

const text=new TextDecoder()
const view=b=>new DataView(b.buffer,b.byteOffset,b.byteLength)
const map=(row,key)=>fields(row.get(key))
const list=(row,key,max=512)=>fieldList(row.get(key),max)
const label=(row,key)=>text.decode(row.get(key)).trim().slice(0,80)
const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y)
const check=ok=>{if(!ok)throw Error('Invalid block data.')}
const edgeKey=(a,b)=>a*1e7+b

// A single native line may have many interpolation handles. Fit successive
// quadratic segments to its saved metric boundary samples. The contour uses
// the same coordinates as the original 2D rest mesh, with Y flipped for SVG.
function fitLine(samples,line,panel,refs,stats){
  const arc=[0]
  for(let i=1;i<samples.length;i++)arc.push(arc[i-1]+dist(samples[i],samples[i-1]))
  function fit(start,end){
    const a=samples[start],b=samples[end],length=arc[end]-arc[start]
    check(length>0&&panel.points.length<256)
    const at=i=>(arc[i]-arc[start])/length
    let sum=0,x=0,y=0
    for(let i=start+1;i<end;i++){
      const t=at(i),s=1-t,w=2*s*t,p=samples[i]
      sum+=w*w
      x+=w*(p.x-s*s*a.x-t*t*b.x)
      y+=w*(p.y-s*s*a.y-t*t*b.y)
    }
    const cx=sum?x/sum:.5*(a.x+b.x),cy=sum?y/sum:.5*(a.y+b.y)
    let peak=0
    for(let i=start+1;i<end;i++){
      const t=at(i),s=1-t,w=2*s*t,p=samples[i]
      peak=Math.max(peak,Math.hypot(p.x-(s*s*a.x+w*cx+t*t*b.x),p.y-(s*s*a.y+w*cy+t*t*b.y)))
    }
    if(peak>.25){
      const mid=(start+end)>>1
      fit(start,mid);fit(mid,end)
      return
    }
    stats.maxFitError=Math.max(stats.maxFitError,peak)
    const p={x:a.x,y:a.y}
    if(sum&&Math.hypot(cx-.5*(a.x+b.x),cy-.5*(a.y+b.y))>.001){p.cx=cx;p.cy=cy}
    if(line.get('bRubberBand')){
      const ratio=line.get('fRubberBandRatio'),k=line.get('fRubberBandK')
      check(Number.isFinite(ratio)&&Number.isFinite(k))
      p.elastic={enabled:true,ratio,strength:Math.max(0,Math.min(1,k/1e7))}
    }
    const edge=panel.points.length
    panel.points.push(p)
    for(let i=start;i<end;i++){
      const j=samples[i].id,k=samples[i+1].id
      const span={panel:panel.id,edge,start:at(i),end:at(i+1)}
      refs.set(edgeKey(j,k),span)
      refs.set(edgeKey(k,j),{...span,start:span.end,end:span.start})
    }
  }
  check(samples.length>=2)
  fit(0,samples.length-1)
}

function outline(raw,id,refs,stats,blockName){
  const shape=map(raw,'mapShape2D'),cloth=map(raw,'mapFabricShape2D')
  const rest=view(map(cloth,'mapMesh2D').get('baRest'))
  const transform=view(map(shape,'mapTransformer2D').get('m3Matrix'))
  const nodes=list(shape,'listPoint').map(point=>{
    const xy=view(point.get('v2Position')),x=xy.getFloat32(0,true),y=xy.getFloat32(4,true)
    const c=k=>transform.getFloat32(k*4,true)
    return {x:x*c(0)+y*c(3)+c(6),y:-(x*c(1)+y*c(4)+c(7))}
  })
  const name=label(map(raw,'mapElement'),'qsNameUTF8')||id
  const anchor=raw.has('mapArrange')?label(map(raw,'mapArrange'),'qsNameUTF8'):''
  const grain=list(cloth,'listGrainLineInfo')[0]?.get('fAngle')??0
  const back=/back/i.test(anchor||name)||/back body/i.test(blockName)
  const panel={id,name,placement:back?'back':'front',grain:grain?-grain:0,points:[]}
  const lines=list(shape,'listLine')
  check(nodes.length===lines.length&&lines.length>=3)
  for(let i=0;i<lines.length;i++){
    const line=lines[i],next=lines[(i+1)%lines.length]
    const samples=list(line,'listMeshPoint',4096).map(mark=>{
      const j=mark.get('uiMeshPointIndex')
      check(Number.isInteger(j)&&j>=0&&8*j+8<=rest.byteLength)
      return {id:j,x:rest.getFloat32(j*8,true),y:-rest.getFloat32(j*8+4,true)}
    })
    check(line.get('uiEndPointIndex')===next.get('uiStartPointIndex'))
    const error=Math.max(dist(samples[0],nodes[line.get('uiStartPointIndex')]),
      dist(samples.at(-1),nodes[line.get('uiEndPointIndex')]))
    check(error<.05)
    stats.maxEndpointError=Math.max(error,stats.maxEndpointError)
    stats.lines++
    fitLine(samples,line,panel,refs,stats)
  }
  return {panel,fabric:cloth.get('iFabricIndex')}
}

function meshPath(line,refs){
  const span=map(line,'mapParamLine')
  if(span.get('uiDepth')!==1)return null
  const lookup=refs.get(span.get('uiSelfIndex'))
  if(!lookup)return null
  const packed=view(line.get('arrMeshPointIndex')),n=packed.getUint32(0,true)
  check(n>1&&n<=8192&&packed.byteLength===5+4*n)
  const segments=[]
  for(let i=1;i<n;i++){
    const a=packed.getUint32(1+4*i,true),b=packed.getUint32(5+4*i,true)
    const edge=lookup.get(edgeKey(a,b))
    if(!edge)return null
    segments.push(edge)
  }
  return segments
}

// Follow the paired boundary sample indices, never assume that two joins
// with equal numbers of sides share the same orientation or break points.
function sewing(block,refs,stats){
  const seams=[]
  for(const group of list(map(block,'mapP2P'),'listSeamLinePairGroup',1024)){
    if(!map(group,'mapSeamLinePairProperty').get('bActive'))continue
    for(const pair of list(map(group,'mapSeamLinePairList'),'listSeamLinePair')){
      if(!pair.get('bActive'))continue
      const a=meshPath(map(pair,'mapSeamLine0'),refs),b=meshPath(map(pair,'mapSeamLine1'),refs)
      if(!a||!b||a.length!==b.length){stats.omittedJoins++;continue}
      stats.joinPairs++
      let prev
      for(let i=0;i<a.length;i++){
        if(prev&&prev.a.edge===a[i].edge&&prev.b.edge===b[i].edge&&prev.a.end===a[i].start&&prev.b.end===b[i].start){
          prev.a.end=a[i].end;prev.b.end=b[i].end
        }else{
          prev={a:{...a[i]},b:{...b[i]}}
          seams.push(prev)
          check(seams.length<=1024)
        }
      }
    }
  }
  return seams
}

function arrange(panels){
  // Pack the 2D pieces in a row and leave room between overlapping pieces
  // in the 3D preview. The temporary top-edge pin can be removed in Draft.
  let left=40
  for(const [i,panel] of panels.entries()){
    const xs=panel.points.map(p=>p.x),ys=panel.points.map(p=>p.y)
    const dx=left-Math.min(...xs),dy=40-Math.min(...ys)
    left=Math.max(...xs)+dx+60
    const levels=ys.map((y,k)=>(y+ys[(k+1)%ys.length])*.5)
    const highest=Math.min(...levels)
    for(const [k,p] of panel.points.entries()){
      // Matching shoulders share the load instead of hanging from one side.
      if(levels[k]<=highest+1)p.pin=true
      p.x+=dx;p.y+=dy
      if(p.cx!=null){p.cx+=dx;p.cy+=dy}
    }
    panel.offsetZ=i&&panel.placement==='back'?-8*i:8*i
  }
}
function parse(input,report){
  const bytes=input instanceof Uint8Array?input:new Uint8Array(input)
  const file=fields(extractRecord(bytes,'.blo')),editor=map(file,'mapPatternEditor')
  const block=map(editor,'mapPatternBlock'),records=list(map(block,'mapPatterns'),'listPattern')
  const name=label(map(editor,'mapBlockInfo'),'strFileName')||'Imported block'
  const stats={lines:0,maxEndpointError:0,maxFitError:0,skippedParts:0,joinPairs:0,omittedJoins:0}
  const parts=[],refs=new Map()
  for(const [i,raw] of records.entries()){
    if(!raw.has('mapFabricShape2D')){stats.skippedParts++;continue}
    const links=new Map()
    refs.set(i,links)
    parts.push(outline(raw,'part-'+(i+1),links,stats,name))
  }
  check(parts.length>0&&parts.length<=64)
  const panels=parts.map(p=>p.panel)
  arrange(panels)
  const seams=sewing(block,refs,stats)
  const pattern={kind:'custom',panels,seams,pins:[],spacing:30}
  const item=createGarment('custom',{name,pattern})
  const materials=list(file,'listFabric').map(physicalRecord)
  for(const {panel,fabric} of parts){
    const source=materials[fabric]
    if(!source)continue
    const region=item.regions[panel.id]
    region.zfab=structuredClone(source)
    Object.assign(region.physical,physicalPreview(source))
  }
  if(materials.length===1){
    item.regions.whole.zfab=materials[0]
    Object.assign(item.regions.whole.physical,physicalPreview(materials[0]))
  }
  report?.(stats)
  return item
}
export function readZmod(input,report){
  try{return parse(input,report)}
  catch(e){throw Error('Cannot import this modular block. Choose a .zmod with saved 2D boundary samples.',{cause:e})}
}

function bounds(panels){
  let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity
  for(const panel of panels)for(const p of panel.points){
    left=Math.min(left,p.x,p.cx??p.x)
    right=Math.max(right,p.x,p.cx??p.x)
    top=Math.min(top,p.y,p.cy??p.y)
    bottom=Math.max(bottom,p.y,p.cy??p.y)
  }
  return {left,top,right,bottom}
}

// Block IDs are local to their original files. Remap the entire reference
// graph before publishing any changes, including pins in drafting coordinates.
export function appendBlock(targetItem,newItem){
  if(targetItem?.type!=='custom'||newItem?.type!=='custom')throw Error('Select a custom pattern before adding a block.')
  const target=targetItem.pattern
  validatePattern(newItem.pattern)
  const {panels,seams,pins,tacks}=structuredClone(newItem.pattern)
  const a=bounds(target.panels),b=bounds(panels)
  // Include control handles in the bounds so even curved edges stay clear.
  const below=a.right+60+(b.right-b.left)>50000
  const dx=(below?a.left:a.right+60)-b.left,dy=(below?a.bottom+60:a.top)-b.top
  const ids=new Map(),regions={...targetItem.regions}
  let serial=1
  for(const panel of panels){
    const source=panel.id
    if(!Object.hasOwn(newItem.regions,source))throw Error('Missing panel fabric.')
    while(Object.hasOwn(regions,panel.id))panel.id='part-'+serial++
    ids.set(source,panel.id)
    regions[panel.id]=structuredClone(newItem.regions[source])
    if(panel.layout){panel.layout.x+=dx;panel.layout.y+=dy}
    for(const p of panel.points){
      p.x+=dx;p.y+=dy
      if(p.cx!=null){p.cx+=dx;p.cy+=dy}
    }
  }
  for(const {a,b} of seams){
    a.panel=ids.get(a.panel)
    b.panel=ids.get(b.panel)
  }
  for(const pin of attachmentPoints({pins,tacks})){
    pin.panel=ids.get(pin.panel)
    pin.x+=dx;pin.y+=dy
  }
  const pattern={...target,panels:target.panels.concat(panels),seams:target.seams.concat(seams),pins:target.pins.concat(pins)}
  if(tacks?.length)pattern.tacks=(target.tacks??[]).concat(tacks)
  validatePattern(pattern)
  return Object.assign(targetItem,{pattern,regions,region:panels[0].id})
}
