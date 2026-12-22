// Extended parametric garment blocks. Draft coordinates are millimetres,
// X centred on each piece and Y down. These generators only use the native
// panel/quadratic-edge/seam schema, so their output can be merged into blocks.
import {normalizePattern} from '../clothing/pattern.js'

const round=n=>Math.round(n*100)/100
const clamp=(n,a,b)=>Math.min(b,Math.max(a,n))
const point=(x,y,{cx,cy,pin,elastic}={})=>({
  x:round(x),y:round(y),
  ...(cx!==undefined&&{cx:round(cx),cy:round(cy)}),
  ...(pin&&{pin:true}),
  ...(elastic&&{elastic})
})
const span=(panel,edge,start=0,end=1)=>({panel,edge,start,end})
const seam=(a,b)=>({a,b})
function moved(points,dy,mirror=false){
  return points.map(({x,y,cx,cy,...rest})=>point(mirror?-x:x,y+dy,{
    ...(cx!==undefined?{cx:mirror?-cx:cx,cy:cy+dy}:{}),...rest
  }))
}
const elastic=()=>({enabled:true,ratio:.95,strength:.7})

function quadraticLength(a,b,c){
  let length=0,previous=a
  for(let i=1;i<=32;i++){
    const t=i/32,s=1-t
    const next={x:s*s*a.x+2*t*s*c.x+t*t*b.x,y:s*s*a.y+2*t*s*c.y+t*t*b.y}
    length+=Math.hypot(next.x-previous.x,next.y-previous.y)
    previous=next
  }
  return length
}

// Solve the outward bulge of a sleeve-cap quadratic. Armhole lengths are
// optional targets; without them a modest cap allowance is derived from the
// bicep/cap chord. The cap is still left open for sewing to a bodice.
function capControl(halfBicep,capHeight,target){
  const a={x:0,y:0},b={x:halfBicep,y:capHeight}
  const chord=Math.hypot(halfBicep,capHeight)
  const middle={x:halfBicep/2,y:capHeight/2}
  const normal={x:capHeight/chord,y:-halfBicep/chord}
  const wanted=clamp(target,chord*1.001,chord*1.65)
  const control=bulge=>({x:middle.x+normal.x*bulge,y:middle.y+normal.y*bulge})
  let low=0,high=chord*.25
  while(quadraticLength(a,b,control(high))<wanted&&high<chord*2)high*=1.5
  for(let i=0;i<24;i++){
    const middle=(low+high)/2
    if(quadraticLength(a,b,control(middle))<wanted)low=middle
    else high=middle
  }
  return control((low+high)/2)
}

// One symmetrical sleeve. The two cap edges are front/back halves; their
// lengths can be driven by frontArmhole/backArmhole when composing a shirt.
function sleevePattern(v){
  const {capHeight,bicepWidth,cuffWidth,length,spacing,capEase,frontArmhole,backArmhole}=v
  const half=bicepWidth/2,cuff=cuffWidth/2
  const cap=Math.min(capHeight,length-120)
  const chord=Math.hypot(half,cap),automatic=chord*(1.08+capEase/100)
  const frontTarget=frontArmhole>0?frontArmhole*(1+capEase/100):automatic
  const backTarget=backArmhole>0?backArmhole*(1+capEase/100):automatic
  const front=capControl(half,cap,frontTarget),back=capControl(half,cap,backTarget)
  const points=[
    point(0,0,{cx:front.x,cy:front.y,pin:true}),
    point(half,cap),
    point(cuff,length,{cx:0,cy:length+12}),
    point(-cuff,length),
    point(-half,cap,{cx:-back.x,cy:back.y})
  ]
  return {kind:'custom',spacing,panels:[
    {id:'sleeve',name:'Set-in sleeve',placement:'front',points}
  ],seams:[
    // Right underarm top-to-bottom meets left underarm top-to-bottom.
    seam(span('sleeve',1),span('sleeve',3,1,0))
  ],pins:[]}
}

// Fitted front/back bodice. Each waist dart is a real V-shaped intake whose
// two internal edges are sewn together, rather than a decorative mark.
function bodicePattern(v){
  const {bust,waist,shoulder,length,neckDepth,dartDepth,spacing}=v
  const shoulderY=18,armholeY=clamp(length*.43,115,length-140)
  const neck=Math.min(82,shoulder*.55)
  const intake=clamp(20+(bust-waist)*.45,24,Math.min(90,waist*.7))
  const dart=intake/2,depth=Math.min(dartDepth,length-armholeY-40)
  const panel=neckline=>[
    point(-shoulder,shoulderY,{pin:true}),
    point(-neck,0,{cx:0,cy:neckline}),
    point(neck,0,{pin:true}),
    point(shoulder,shoulderY,{cx:shoulder-14,cy:armholeY*.72}),
    point(bust,armholeY,{cx:bust+(waist-bust)*.15,cy:(armholeY+length)/2}),
    point(waist,length),
    point(dart,length),
    point(0,length-depth),
    point(-dart,length),
    point(-waist,length,{cx:-bust-(waist-bust)*.15,cy:(armholeY+length)/2}),
    point(-bust,armholeY,{cx:-shoulder+14,cy:armholeY*.72})
  ]
  const front=panel(neckDepth),back=moved(panel(Math.max(35,neckDepth*.45)),length+80)
  const seams=[0,2,4,9].map(edge=>seam(span('front',edge),span('back',edge)))
  for(const id of ['front','back'])seams.push(seam(span(id,6),span(id,7,1,0)))
  return {kind:'shirt',spacing,panels:[
    {id:'front',name:'Fitted front',placement:'front',points:front},
    {id:'back',name:'Fitted back',placement:'back',points:back}
  ],seams,pins:[]}
}

// One leg, to be mirrored for a pair. Front/back crotch edges remain open for
// the mirrored leg; the top edges form an integrated elastic waistband.
function trouserPattern(v){
  const {waist,hip,inseam,outseam,legWidth,cuffWidth,spacing}=v
  const waistX=waist/4,hipX=hip/4,kneeX=legWidth/2,cuffX=cuffWidth/2
  const rise=clamp(outseam-inseam,170,outseam*.42)
  const legLength=outseam-rise,hipY=Math.min(190,rise*.62),kneeY=rise+legLength*.52
  const crotchX=Math.max(kneeX,waistX)+hip*.055
  const panel=back=>[
    point(-waistX,0,{cx:0,cy:8,pin:true,elastic:elastic()}),
    point(waistX,0,{pin:true,...(back
      ?{cx:crotchX+hip*.018,cy:rise*.48}
      :{cx:waistX-waist*.018,cy:rise*.62})}),
    point(crotchX,rise),
    point(kneeX,kneeY),
    point(cuffX,outseam,{cx:0,cy:outseam+12}),
    point(-cuffX,outseam),
    point(-kneeX,kneeY),
    point(-hipX,hipY,{cx:-hipX-(waistX-hipX)*.12,cy:hipY*.45})
  ]
  const front=panel(false),back=moved(panel(true),outseam+80)
  const seams=[2,3,5,6,7].map(edge=>seam(span('front',edge),span('back',edge)))
  return {kind:'custom',spacing,panels:[
    {id:'front',name:'Leg front (mirror for pair)',placement:'front',points:front},
    {id:'back',name:'Leg back (mirror for pair)',placement:'back',points:back}
  ],seams,pins:[]}
}

// Curved collar stand. Its short ends sew into a loop; the lower curved edge
// remains open for attachment to the neckline.
function collarPattern(v){
  const {length,height,curveDepth,spacing}=v,half=length/2
  const points=[
    point(-half,curveDepth,{cx:0,cy:0,pin:true}),
    point(half,curveDepth,{pin:true}),
    point(half,height+curveDepth,{cx:0,cy:height}),
    point(-half,height+curveDepth)
  ]
  return {kind:'custom',spacing,panels:[
    {id:'stand',name:'Collar stand',placement:'front',points}
  ],seams:[seam(span('stand',1),span('stand',3,1,0))],pins:[]}
}

// Half-hood panels. Edge 0 is the curved centre seam; the shaped opposite
// boundary is the face opening and the lower edge attaches to the neckline.
function hoodPattern(v){
  const {width,height,depth,curve,spacing}=v
  const right=[
    point(0,height,{cx:curve,cy:height*.42,pin:true}),
    point(0,0,{cx:width*.28,cy:-curve*.3,pin:true}),
    point(width*.68,0),
    point(width,depth,{cx:width+curve*.35,cy:height*.42}),
    point(width,height*.72),
    point(width*.52,height,{cx:width*.18,cy:height+curve*.28,pin:true})
  ]
  const left=moved(right,0,true),rightMoved=moved(right,height+70)
  return {kind:'custom',spacing,panels:[
    {id:'left',name:'Hood left',placement:'front',points:left},
    {id:'right',name:'Hood right',placement:'back',points:rightMoved}
  ],seams:[seam(span('left',0),span('right',0))],pins:[]}
}

const mm='mm',pct='%'
export const extendedBlocks=[
  {id:'set-in-sleeve',name:'Set-in sleeve',description:'One sleeve with separately shaped front/back cap halves, matched underarm seams and a curved cuff hem. Optional armhole lengths size the cap halves with capEase; sew the open cap edges to a bodice when composing a garment.',
    kind:'custom',make:sleevePattern,parameters:[
      {name:'capHeight',label:'Cap height',min:70,max:220,default:130,step:1,unit:mm},
      {name:'bicepWidth',label:'Bicep width',min:240,max:480,default:340,step:1,unit:mm},
      {name:'cuffWidth',label:'Cuff width',min:120,max:340,default:230,step:1,unit:mm},
      {name:'length',label:'Sleeve length',min:320,max:760,default:580,step:1,unit:mm},
      {name:'spacing',label:'Particle spacing',min:10,max:60,default:24,step:1,unit:mm},
      {name:'capEase',label:'Cap ease',min:0,max:20,default:5,step:1,unit:pct},
      {name:'frontArmhole',label:'Front armhole length (0 = automatic)',min:0,max:500,default:0,step:1,unit:mm},
      {name:'backArmhole',label:'Back armhole length (0 = automatic)',min:0,max:500,default:0,step:1,unit:mm}
    ]},
  {id:'bodice',name:'Fitted bodice',description:'Front/back fitted bodice with shoulder and side seams, open armholes, neckline depth control and sewn waist-to-bust dart wedges on both panels.',
    kind:'shirt',make:bodicePattern,parameters:[
      {name:'bust',label:'Bust half-width',min:160,max:280,default:210,step:1,unit:mm},
      {name:'waist',label:'Waist half-width',min:120,max:240,default:170,step:1,unit:mm},
      {name:'shoulder',label:'Shoulder half-width',min:110,max:175,default:140,step:1,unit:mm},
      {name:'length',label:'Bodice length',min:280,max:540,default:400,step:1,unit:mm},
      {name:'neckDepth',label:'Front neckline depth',min:40,max:220,default:110,step:1,unit:mm},
      {name:'dartDepth',label:'Waist dart depth',min:40,max:180,default:105,step:1,unit:mm},
      {name:'spacing',label:'Particle spacing',min:10,max:60,default:24,step:1,unit:mm}
    ]},
  {id:'trouser-basic',name:'Basic trouser leg',description:'Front/back panels for one trouser leg with shaped crotch curves, matched side seams and inseams, curved hems and an integrated elastic waistband. Mirror the pair and sew the open crotch edges for full trousers.',
    kind:'custom',make:trouserPattern,parameters:[
      {name:'waist',label:'Waist circumference',min:560,max:1100,default:760,step:1,unit:mm},
      {name:'hip',label:'Hip circumference',min:700,max:1300,default:960,step:1,unit:mm},
      {name:'inseam',label:'Inseam',min:450,max:850,default:710,step:1,unit:mm},
      {name:'outseam',label:'Outseam',min:750,max:1200,default:980,step:1,unit:mm},
      {name:'legWidth',label:'Leg width at knee',min:160,max:340,default:230,step:1,unit:mm},
      {name:'cuffWidth',label:'Cuff width',min:120,max:280,default:180,step:1,unit:mm},
      {name:'spacing',label:'Particle spacing',min:10,max:60,default:28,step:1,unit:mm}
    ]},
  {id:'collar-stand',name:'Collar stand',description:'A curved rectangular collar band with matched short ends sewn into a loop and an open lower edge for the neckline.',
    kind:'custom',make:collarPattern,parameters:[
      {name:'length',label:'Neckline length',min:280,max:620,default:440,step:1,unit:mm},
      {name:'height',label:'Stand height',min:20,max:80,default:38,step:1,unit:mm},
      {name:'curveDepth',label:'Band curvature',min:0,max:100,default:26,step:1,unit:mm},
      {name:'spacing',label:'Particle spacing',min:10,max:60,default:18,step:1,unit:mm}
    ]},
  {id:'hood',name:'Two-panel hood',description:'Mirrored left/right hood panels with a matched curved centre seam, shaped face opening and open lower neckline edge.',
    kind:'custom',make:hoodPattern,parameters:[
      {name:'width',label:'Hood panel width',min:220,max:420,default:280,step:1,unit:mm},
      {name:'height',label:'Hood height',min:260,max:480,default:340,step:1,unit:mm},
      {name:'depth',label:'Face opening drop',min:40,max:170,default:100,step:1,unit:mm},
      {name:'curve',label:'Hood curvature',min:0,max:110,default:55,step:1,unit:mm},
      {name:'spacing',label:'Particle spacing',min:10,max:60,default:24,step:1,unit:mm}
    ]}
]

export function generateExtendedBlock(id,params={}){
  const block=extendedBlocks.find(b=>b.id===id)
  if(!block)throw Error('Unknown extended block "'+id+'".')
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

export function describeExtendedBlocks(){
  return extendedBlocks.map(block=>{
    const draft=generateExtendedBlock(block.id)
    return {id:block.id,name:block.name,description:block.description,kind:block.kind,
      parameters:block.parameters,panels:draft.pattern.panels.length,seams:draft.pattern.seams.length}
  })
}
