// Parametric garment blocks for MCP drafting. Each block emits a complete
// sewing pattern in drafting millimetres (X centred on the panel, Y down)
// using the same wrap coordinates as the native shirt, skirt and dress blocks.
import {createPattern,normalizePattern,validatePattern,edgeLength,outline} from '../clothing/pattern.js'
import {checkPattern} from './pattern.js'
import {extendedBlocks} from './garment-blocks-extended.js'

const round=n=>Math.round(n*100)/100
const clamp=(n,a,b)=>Math.min(b,Math.max(a,n))
const num=(value,fallback,min,max)=>Number.isFinite(value)?clamp(value,min,max):fallback

const point=(x,y,{cx,cy,pin,elastic}={})=>({
  x:round(x),y:round(y),
  ...(cx!==undefined&&{cx:round(cx),cy:round(cy)}),
  ...(pin&&{pin:true}),
  ...(elastic&&{elastic})
})
function moved(points,dy){
  return points.map(({x,y,cx,cy,...rest})=>point(x,y+dy,{...(cx!==undefined?{cx,cy:cy+dy}:{}),...rest}))
}

// Sleeveless top: shoulders, rounded neckline, armholes and two-panel side seams.
function teePattern(v){
  const {shoulder,neck,neckDepth,armholeDepth:armhole,length,hemFlare,spacing}=v
  const hemX=235+hemFlare,waistX=184,shoulderY=18,waistY=363
  const armCtrlX=shoulder-18,armCtrlY=shoulderY+(armhole-shoulderY)*0.72
  const sideCtrlY=waistY+(length-waistY)*0.43
  const panel=depth=>[
    point(-shoulder,shoulderY,{pin:true}),
    point(-neck,0,{cx:0,cy:depth}),
    point(neck,0,{pin:true}),
    point(shoulder,shoulderY,{cx:armCtrlX,cy:armCtrlY}),
    point(225,armhole,{cx:215,cy:armhole+77}),
    point(waistX,waistY,{cx:hemX,cy:sideCtrlY}),
    point(hemX,length,{cx:0,cy:length+24}),
    point(-hemX,length,{cx:-hemX,cy:sideCtrlY}),
    point(-waistX,waistY,{cx:-215,cy:armhole+77}),
    point(-225,armhole,{cx:-armCtrlX,cy:armCtrlY})
  ]
  const front=panel(neckDepth),back=moved(panel(neckDepth*0.62),length+80)
  const seams=[0,2,4,5,7,8].map(edge=>({a:{panel:'front',edge},b:{panel:'back',edge}}))
  return {kind:'shirt',spacing,panels:[
    {id:'front',name:'Front',placement:'front',points:front},
    {id:'back',name:'Back',placement:'back',points:back}
  ],seams,pins:[]}
}

// Longer flared dress using the native dress wrap widths.
function tunicPattern(v){
  const {shoulder,neck,neckDepth,armholeDepth:armhole,waist:waistX,hip:hipX,hem:hemX,length,spacing}=v
  const shoulderY=18,waistY=363
  const hipY=clamp(length*0.613,waistY+90,555)
  const armCtrlX=shoulder-18,armCtrlY=shoulderY+(armhole-shoulderY)*0.72
  const sideCtrlX=waistX+(hipX-waistX)*0.72
  const sideCtrlY=waistY+(hipY-waistY)*0.35
  const panel=depth=>[
    point(-shoulder,shoulderY,{pin:true}),
    point(-neck,0,{cx:0,cy:depth}),
    point(neck,0,{pin:true}),
    point(shoulder,shoulderY,{cx:armCtrlX,cy:armCtrlY}),
    point(225,armhole,{cx:215,cy:armhole+77}),
    point(waistX,waistY,{cx:sideCtrlX,cy:sideCtrlY}),
    point(hipX,hipY),
    point(hemX,length,{cx:0,cy:length+33}),
    point(-hemX,length),
    point(-hipX,hipY,{cx:-sideCtrlX,cy:sideCtrlY}),
    point(-waistX,waistY,{cx:-215,cy:armhole+77}),
    point(-225,armhole,{cx:-armCtrlX,cy:armCtrlY})
  ]
  const front=panel(neckDepth),back=moved(panel(neckDepth*0.62),length+90)
  const seams=[0,2,4,5,6,8,9,10].map(edge=>({a:{panel:'front',edge},b:{panel:'back',edge}}))
  return {kind:'dress',spacing,panels:[
    {id:'front',name:'Front',placement:'front',points:front},
    {id:'back',name:'Back',placement:'back',points:back}
  ],seams,pins:[]}
}

// A-line skirt with optional knife pleats. Elastic waist on both panels.
function skirtPattern(v){
  const {waist,hip,hem,length,spacing,pleatCount,pleatDepth,pleatPress,pleatStitch,pleatHem}=v
  const hipY=Math.min(195,length*0.45)
  const ctrlX=waist+(hip-waist)*0.9,ctrlY=hipY*0.38
  const elastic={enabled:true,ratio:0.95,strength:0.7}
  const panel=()=>[
    point(-waist,0,{pin:true,elastic}),
    point(waist,0,{cx:ctrlX,cy:ctrlY}),
    point(hip,hipY),
    point(hem,length,{cx:0,cy:length+36}),
    point(-hem,length),
    point(-hip,hipY,{cx:-ctrlX,cy:ctrlY})
  ]
  const front=panel(),back=moved(panel(),length+70)
  const seams=[1,2,4,5].map(edge=>({a:{panel:'front',edge},b:{panel:'back',edge}}))
  const pattern={kind:'skirt',spacing,panels:[
    {id:'front',name:'Front',placement:'front',points:front},
    {id:'back',name:'Back',placement:'back',points:back}
  ],seams,pins:[]}
  if(pleatCountActive(pleatCount)){
    pattern.block='knife'
    pattern.pleats={count:clamp(2*Math.round(pleatCount/2),8,32),depth:pleatDepth,press:pleatPress,stitch:pleatStitch,hem:pleatHem}
  }
  return pattern
}
const pleatCountActive=n=>n>=1

function nativePattern(kind,params){
  const pattern=createPattern(kind)
  if(params.spacing!==undefined)pattern.spacing=params.spacing
  return pattern
}

const mm='mm'
const pct='%'
export const blocks=[
  {id:'tee',name:'Boxy tee',description:'Sleeveless two-panel top with a rounded neckline, armholes and side seams. Follows the native shirt wrap widths.',
    kind:'shirt',make:teePattern,parameters:[
      {name:'shoulder',label:'Shoulder half-width',min:110,max:175,default:142,step:1,unit:mm},
      {name:'neck',label:'Neck half-width',min:45,max:115,default:79,step:1,unit:mm},
      {name:'neckDepth',label:'Front neckline depth',min:40,max:280,default:160,step:1,unit:mm},
      {name:'armholeDepth',label:'Armhole depth',min:150,max:250,default:198,step:1,unit:mm},
      {name:'length',label:'Length',min:360,max:720,default:560,step:1,unit:mm},
      {name:'hemFlare',label:'Hem flare',min:-40,max:80,default:0,step:1,unit:mm},
      {name:'spacing',label:'Particle spacing',min:10,max:60,default:26,step:1,unit:mm}
    ]},
  {id:'tunic-dress',name:'Tunic dress',description:'Sleeveless flared dress with waist and hip shaping and a curved hem. Follows the native dress wrap widths.',
    kind:'dress',make:tunicPattern,parameters:[
      {name:'shoulder',label:'Shoulder half-width',min:110,max:175,default:142,step:1,unit:mm},
      {name:'neck',label:'Neck half-width',min:45,max:115,default:79,step:1,unit:mm},
      {name:'neckDepth',label:'Front neckline depth',min:40,max:300,default:170,step:1,unit:mm},
      {name:'armholeDepth',label:'Armhole depth',min:150,max:250,default:198,step:1,unit:mm},
      {name:'waist',label:'Waist half-width',min:150,max:220,default:184,step:1,unit:mm},
      {name:'hip',label:'Hip half-width',min:200,max:300,default:254,step:1,unit:mm},
      {name:'hem',label:'Hem half-width',min:230,max:450,default:330,step:1,unit:mm},
      {name:'length',label:'Length',min:520,max:1080,default:860,step:1,unit:mm},
      {name:'spacing',label:'Particle spacing',min:10,max:60,default:30,step:1,unit:mm}
    ]},
  {id:'a-line-skirt',name:'A-line skirt',description:'Two-panel flared skirt with an elastic waist. Set pleatCount to 8-32 for a knife-pleated skirt block.',
    kind:'skirt',make:skirtPattern,parameters:[
      {name:'waist',label:'Waist half-width',min:120,max:235,default:180,step:1,unit:mm},
      {name:'hip',label:'Hip half-width',min:185,max:320,default:250,step:1,unit:mm},
      {name:'hem',label:'Hem half-width',min:230,max:470,default:331,step:1,unit:mm},
      {name:'length',label:'Length',min:280,max:760,default:488,step:1,unit:mm},
      {name:'spacing',label:'Particle spacing',min:10,max:60,default:30,step:1,unit:mm},
      {name:'pleatCount',label:'Knife pleats (0 = off)',min:0,max:32,default:0,step:2,unit:''},
      {name:'pleatDepth',label:'Pleat depth',min:3,max:45,default:28,step:1,unit:mm},
      {name:'pleatPress',label:'Pleat press',min:0,max:100,default:85,step:1,unit:pct},
      {name:'pleatStitch',label:'Pleat stitch',min:0,max:250,default:105,step:1,unit:mm},
      {name:'pleatHem',label:'Pleat hem',min:0,max:60,default:22,step:1,unit:mm}
    ]},
  {id:'shirt',name:'Native shirt block',description:'The original sleeveless top block from humanoit_read_pattern.',
    kind:'shirt',make:(v)=>nativePattern('shirt',v),parameters:[
      {name:'spacing',label:'Particle spacing',min:5,max:100,default:30,step:1,unit:mm}
    ]},
  {id:'skirt',name:'Native skirt block',description:'The original skirt block from humanoit_read_pattern.',
    kind:'skirt',make:(v)=>nativePattern('skirt',v),parameters:[
      {name:'spacing',label:'Particle spacing',min:5,max:100,default:30,step:1,unit:mm}
    ]},
  {id:'dress',name:'Native dress block',description:'The original dress block from humanoit_read_pattern.',
    kind:'dress',make:(v)=>nativePattern('dress',v),parameters:[
      {name:'spacing',label:'Particle spacing',min:5,max:100,default:34,step:1,unit:mm}
    ]},
  {id:'custom',name:'Blank panel',description:'A single blank front panel from humanoit_read_pattern for free drafting.',
    kind:'custom',make:(v)=>nativePattern('custom',v),parameters:[
      {name:'spacing',label:'Particle spacing',min:5,max:100,default:30,step:1,unit:mm}
    ]},
  ...extendedBlocks
]

export function generateBlock(id,params={}){
  const block=blocks.find(b=>b.id===id)
  if(!block)throw Error('Unknown block "'+id+'". Read humanoit_list_blocks for available blocks.')
  const allowed=new Set(block.parameters.map(p=>p.name))
  for(const key of Object.keys(params??{}))if(!allowed.has(key))
    throw Error('Unknown parameter "'+key+'" for block "'+id+'". Allowed: '+[...allowed].join(', ')+'.')
  const values={}
  for(const spec of block.parameters){
    const raw=params?.[spec.name]
    values[spec.name]=Number.isFinite(raw)?clamp(raw,spec.min,spec.max):spec.default
  }
  const raw=block.make(values)
  const pattern=normalizePattern({seams:[],pins:[],...raw},raw.kind,true)
  return {id:block.id,name:block.name,kind:raw.kind,pattern}
}

export function describeBlocks(){
  return blocks.map(block=>{
    const draft=generateBlock(block.id)
    return {id:block.id,name:block.name,description:block.description,kind:block.kind,
      parameters:block.parameters,panels:draft.pattern.panels.length,seams:draft.pattern.seams.length}
  })
}

const fmt=n=>Math.round(n*10)/10
export function diagnosePattern(pattern){
  const errors=[],warnings=[]
  let valid=true
  try{validatePattern(pattern)}catch(error){valid=false;errors.push(String(error.message||error))}
  const panels=[],byId=new Map()
  for(const panel of pattern?.panels??[]){
    try{
      const path=outline(panel)
      let area=0,perimeter=0
      for(let i=0;i<path.length;i++){
        const a=path[i],b=path[(i+1)%path.length]
        area+=a.x*b.y-a.y*b.x
        perimeter+=Math.hypot(b.x-a.x,b.y-a.y)
      }
      panels.push({id:String(panel.id),points:panel.points.length,areaMm2:round(Math.abs(area)/2),perimeterMm:round(perimeter),
        placement:panel.placement==='back'?'back':'front'})
      byId.set(panel.id,panel)
    }catch{/* Reported by validatePattern. */}
  }
  const seams=[]
  for(const [index,seam] of (pattern?.seams??[]).entries()){
    const a=seam?.a??{},b=seam?.b??{}
    const pa=byId.get(a.panel),pb=byId.get(b.panel)
    const label=s=>String(s.panel??'?')+':edge '+String(s.edge??'?')
    if(!pa||!pb||!Number.isInteger(a.edge)||!Number.isInteger(b.edge)||a.edge<0||b.edge<0||a.edge>=pa.points.length||b.edge>=pb.points.length){
      seams.push({index,a:label(a),b:label(b),lengthAMm:0,lengthBMm:0,mismatchMm:0,gathered:!!seam?.ease,ok:false})
      warnings.push('Seam '+(index+1)+' refers to a missing panel or edge.')
      continue
    }
    const la=edgeLength(pa,a.edge,a.start??0,a.end??1),lb=edgeLength(pb,b.edge,b.start??0,b.end??1)
    const mismatch=Math.abs(la-lb),gathered=!!seam.ease
    const ok=gathered||mismatch<=Math.max(3,Math.max(la,lb)*0.04)
    seams.push({index,a:label(a),b:label(b),lengthAMm:round(la),lengthBMm:round(lb),mismatchMm:round(mismatch),gathered,ok})
    if(!ok)warnings.push('Seam '+(index+1)+' ('+label(a)+' to '+label(b)+') differs by '+fmt(mismatch)+' mm.')
  }
  let mesh
  if(valid){
    try{
      const stats=checkPattern({pattern})
      mesh={vertices:stats.vertices,triangles:stats.triangles}
    }catch(error){valid=false;errors.push(String(error.message||error))}
  }
  return {valid,errors:errors.slice(0,64),warnings:warnings.slice(0,128),panels:panels.slice(0,64),seams:seams.slice(0,1024),
    pins:pattern?.pins?.length??0,tacks:pattern?.tacks?.length??0,...(mesh?{mesh}:{})}
}
