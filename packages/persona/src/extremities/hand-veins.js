import {veinSpan} from './foot-veins.js'

// The dorsal chart runs from the wrist (0) to the MCP row (75).
// Across the hand, the index and little knuckles are at −30 and +30.
// The three interdigital tributaries leave the knuckles clear. Their
// relative depth changes along the way to the radial and ulnar collectors.
// Each knot stores its chart position, radius and superficial visibility.
const wrist=[8,0],fork=[7,16],middle=[.5,36],radial=[-17,23],outer=[15,33]
const route=(weight,...points)=>({weight,points})
export const handVeinRoutes=[
  route('central',[[4,-46],1.45,0],[[4,-22],1.58,.81],[wrist,1.45,.66],[fork,1.58,.85],
    [middle,1.21,.70],[[-1,51],1.03,.52],[[1,74],.65,0]),
  route('central',[fork,1.14,.31],[outer,1.27,.62],[[19,47],.94,.34],[[20,70],.64,0]),
  route('lateral',[[-25,-42],1.45,0],[[-24,-4],1.34,.25],[radial,1.13,.32],
    [[-21,48],.95,.43],[[-19,75],.62,0]),
  route('lateral',[radial,.91,.16],[[-9,32],1,.26],[middle,.88,.17]),
  route('central',[wrist,1,.21],[[17,-13],.98,.29],[[19,-38],.72,0]),
  route('lateral',[outer,.89,.18],[[26,25],1.18,.26],[[30,8],.86,0])
]

// Share the continuous, pixel-filtered tube profile in footVeinGLSL.
// A fourth-power soft maximum keeps one crest at shared junctions.
// The routes use the same table walk as the foot: one footSpan call site
// instead of one inlined copy per segment keeps driver compile time short.
const glslVec=values=>'vec'+values.length+'('+values.map(t=>t.toFixed(5)).join(',')+')'
function veinTables(){
  const basis=[],curve=[],shape=[],rates=[],owner=[]
  handVeinRoutes.forEach(({points},p)=>{
    for(let i=0;i<points.length-1;i++){
      const span=veinSpan(points,i)
      basis.push(glslVec(span[0]));curve.push(glslVec(span[1]))
      shape.push(glslVec(span[2]));rates.push(glslVec(span[3]))
      owner.push(p)
    }
  })
  const lateral=handVeinRoutes.map(p=>p.weight==='lateral'?'1.':'0.')
  const table=(type,name,list)=>`const ${type} ${name}[${list.length}]=${type}[${list.length}](${list.join(',')});`
  return [
    table('vec4','HAND_VEIN_BASIS',basis),table('vec3','HAND_VEIN_CURVE',curve),
    table('vec4','HAND_VEIN_SHAPE',shape),table('vec4','HAND_VEIN_RATES',rates),
    table('int','HAND_VEIN_PATH',owner),table('float','HAND_VEIN_LATERAL',lateral)
  ].join('\n')
}
const handVeinCount=handVeinRoutes.reduce((n,p)=>n+p.points.length-1,0)

// Settings are independent pigment, relief, width and layout fractions.
// Vary the whole chart so a layout change cannot detach a tributary.
// Small side-specific bends keep the two hands related without mirroring
// vessels exactly. Both color and relief follow the same rest coordinates.
export const handVeinGLSL=`
${veinTables()}
void handVessels(inout SkinSample s,vec2 uv,float side,float pixel,float mask,vec4 settings){
  if(mask<=0.||settings.x+settings.y<=0.||pixel>=5.)return;
  mask*=smoothstep(-46.,-23.,uv.y)*(1.-smoothstep(55.,75.,uv.y))*(1.-smoothstep(2.,5.,pixel));
  if(mask<=0.)return;
  // The broad collecting path is visible through a thicker layer over
  // the metacarpals. The extra attenuation follows the swept vein chart.
  float cover=footGauss((uv.y-38.)/17.)*footGauss((uv.x-6.)/15.);
  float layoutMix=settings.w-.5;
  float distal=smoothstep(17.,72.,uv.y);
  uv.x-=layoutMix*mix(24.,4.,distal);
  uv+=vec2(1.85,1.43)*sin(.047*uv.yx+.028*uv+side*vec2(1.3,2.3)+layoutMix*4.);
  uv+=vec2(.61,.55)*sin(.141*uv.yx-.061*uv-side+layoutMix*6.);
  float width=settings.z*(1.+.09*sin(.137*uv.y-.08*uv.x+side));
  float central=.61+.39*smoothstep(-.48,-.07,layoutMix);
  float lateral=.48+.92*(1.-smoothstep(-.5,.01,layoutMix))+.27*smoothstep(.19,.5,layoutMix);
  vec2 field=vec2(0.);
  vec4 path=vec4(0.);
  int current=-1;
  for(int i=0;i<${handVeinCount};i++){
    int p=HAND_VEIN_PATH[i];
    if(p!=current){
      if(current>=0){
        path*=mix(central,lateral,HAND_VEIN_LATERAL[current]);
        path*=path;
        field+=path.xy*path.xy;
      }
      path=vec4(0.);
      current=p;
    }
    footSpan(path,uv,pixel,width,0.,HAND_VEIN_BASIS[i],HAND_VEIN_CURVE[i],HAND_VEIN_SHAPE[i],HAND_VEIN_RATES[i]);
  }
  if(current>=0){
    path*=mix(central,lateral,HAND_VEIN_LATERAL[current]);
    path*=path;
    field+=path.xy*path.xy;
  }
  field=sqrt(sqrt(field));
  // Buried segments retain a diffuse color after the skin above them
  // flattens. Attenuate reflected light, never add blue to the albedo.
  float crest=.80+.17*sin(.090*uv.y+.074*uv.x+side)+.09*sin(.164*uv.y-.051*uv.x);
  vec3 extinction=mix(vec3(.32,.110,.066),vec3(.285,.146,.117),crest);
  extinction*=1.+cover*vec3(.40,1.15,.72);
  float absorb=mask*settings.x*field.x*(.55+.5*crest);
  s.pigment*=exp(-extinction*absorb);
  float ridge=mask*settings.y*field.y*crest*crest;
  // One studio height unit is 0.105 mm.
  s.height+=6.2*ridge/(1.+.45*ridge);
}
`
