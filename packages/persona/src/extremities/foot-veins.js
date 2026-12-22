// Reference coordinates (mm) unroll the instep toward the front of the ankle.
// The arch is a collector between marginal veins. Tributaries approach between
// metatarsals. The proximal network reconnects instead of recursively forking.
// https://www.ncbi.nlm.nih.gov/sites/books/NBK542295/
const medial=[116,96],first=[138,118],second=[154,106],third=[172,105],lateral=[183,84]
const inner=[106,64],outer=[168,50],fork=[136,82],high=[128,54]
const web1=[143,137],web2=[166,132],web3=[182,125],web4=[193,109]

// Each knot carries width and superficial visibility. Shared locations keep
// tributaries attached when the arch shifts or the character is mirrored.
// Each vector gives visibility at the original, swept, lateral and double
// arch settings. Blend whole paths, with shared junctions in the same chart.
// Fine paths form a separate layer so they can be suppressed on soft skin.
const route=(visibility,points,fine=false)=>({visibility,points,fine})
// The swept layout has a single visible stem. Its uneven forks
// emerge gradually between the long extensor tendons. The transverse
// drainage is buried, so no closed ring is visible over the ball.
const split=[152.5,26],twig=[163.5,63],upstream=[146.5,10]
const lateralFork=[163,78],inlet=[154,31]
export const footVeinPaths=[
  route([0,.91,0,0],[[[131.5,-25],1.66,0],[[141.5,-3],1.62,.04],[upstream,1.67,.18],
    [split,1.52,.28],[[156.5,36],1.39,.58],[[162.5,48],1.63,.71],[twig,1.78,.81],
    [[163.5,74],1.59,.88],[[169.5,86],1.7,.67],[[172.5,96],1.59,.32],[[177.5,116],.98,0]]),
  route([0,1,0,0],[[upstream,1.52,.08],[[152.5,20],1.43,.33],[[161.5,26],1.29,.9],
    [[166.5,34],1.16,.43],[[166.5,43],.72,0]]),
  route([0,.63,0,0],[[split,1.44,.13],[[152.5,37],1.36,.39],[[156.5,43],1.18,.36],[[162.5,49],.75,0]],true),
  route([0,1,0,0],[[upstream,1.43,.05],[[138.5,30],1.19,.04],[[143.5,40],1.32,.18],
    [[153.5,46],1.17,.5],[[163.5,51],.79,0]],true),
  route([0,.23,0,0],[[twig,1.5,.33],[[160.5,76],1.51,.62],[[157.5,91],1.18,.34],[[159.5,105],.77,0]],true),
  route([0,.72,0,0],[[twig,1.04,.09],[[170.5,76],1.09,.15],[lateral,.7,0]],true),
  // A second silhouette follows the lateral edge. One longer diagonal
  // tributary crosses the dorsum before fading near the second ray.
  route([0,0,1,0],[[[141,-23],1.78,0],[inlet,1.84,.72],[outer,1.78,.90],
    [lateralFork,1.54,.76],[[174,100],1.47,.62],[web4,1.16,.25],[[199,129],.8,0]]),
  route([0,0,1,0],[[lateralFork,1.43,.77],[[151,92],1.46,.59],
    [[144,112],1.29,.51],[[148,140],.85,0]]),
  route([0,0,1,0],[[inlet,1.06,.51],[[145,61],1.02,.35],[[128,88],.75,0]],true),
  route([0,0,1,0],[[outer,1.26,.55],[[177,75],1.11,.4],[[191,92],.79,0]],true),
  // Anterior ankle, medial margin, dorsal arch and outer return.
  route([1,0,0,1],[[[102,-24],2.45,0],[[104,21],2.34,.64],[inner,2.18,.95],[medial,2.25,.79],
    [first,1.81,.74],[second,1.5,.31],[third,1.6,.58],[lateral,1.77,.8],
    [outer,2.14,.78],[[158,6],2.05,.31],[[154,-24],1.89,0]]),
  // A loose proximal connection and a finer returning loop.
  route([1,0,0,.81],[[inner,1.52,.78],[high,1.5,.61],[fork,1.67,.88],[second,1.41,.42]]),
  route([1,0,0,.2],[[fork,1.12,.55],[[148,72],1.04,.35],[outer,1.22,.42]],true),
  route([1,0,0,.6],[[high,1.29,.46],[[124,33],1.08,.5],[[111,3],.86,0]],true),
  // Irregular metatarsal passages and their short digital tributaries.
  route([1,0,0,.81],[[first,1.21,.6],[web1,1.13,.46],[[152,168],.76,0]]),
  route([1,0,0,.3],[[web1,.74,.34],[[135,158],.52,0]],true),
  route([1,0,0,1],[[second,1.09,.48],[web2,.95,.55],[[172,160],.67,0]]),
  route([1,0,0,1],[[web2,.68,.35],[[158,154],.49,0]],true),
  route([1,0,0,.71],[[third,.98,.44],[web3,.87,.36],[[190,145],.53,0]]),
  route([1,0,0,.8],[[lateral,1.19,.61],[web4,1.06,.42],[[198,133],.67,0]]),
  route([1,0,0,.48],[[web4,.75,.32],[web3,.81,.3]],true),
  route([1,0,0,.19],[[web3,.62,.23],[[176,147],.49,0]],true),
  route([1,0,0,.37],[[inner,1.17,.56],[[124,79],.96,.41],[fork,1.18,.38]],true),
  route([1,0,0,.61],[[outer,1.33,.44],[[159,36],1.14,.53],[[149,18],.86,.38],[[137,-12],.61,0]],true),
  route([1,0,0,.86],[[medial,1.56,.63],[[111,123],1.34,.46],[[122,161],.83,0]]),
  // A more direct drain on either side of the instep, and an alternate
  // transverse collector proximal to the usual arch. Ends join existing knots.
  route([0,0,0,.18],[[high,1.53,.71],[[131,74],1.77,.85],[[129,96],1.75,.79],[first,1.42,.64]]),
  route([0,0,0,.24],[[outer,1.65,.64],[[163,68],1.57,.83],[[166,85],1.48,.79],[third,1.26,.49]]),
  route([0,0,0,1],[[medial,1.21,.56],[fork,1.32,.64],[[161,88],1.25,.77],[lateral,1.42,.51]]),
  route([0,0,0,1],[[first,.9,.47],[[151,129],.85,.42],[web2,.71,.35]],true)
]
export const footVeinRoutes=footVeinPaths.map(path=>path.points)

// Precompute cubic coefficients in the segment's local chord frame. The
// fragment shader only evaluates the curves near the sampled patch. This
// leaves the existing texture unit budget intact in both live and UV passes.
export function veinSpan(route,i){
  const [[x,y],r,a]=route[i],[[u,v],s,b]=route[i+1]
  const dx=u-x,dy=v-y,len=Math.hypot(dx,dy)
  function slope(k){
    const [[x0,y0]]=route[Math.max(0,k-1)],[[x1,y1]]=route[Math.min(route.length-1,k+1)]
    const tx=x1-x0,ty=y1-y0
    return Math.max(-1.45,Math.min(1.45,(dx*ty-dy*tx)/Math.max(1,dx*tx+dy*ty)))
  }
  // Derivatives share the same arc-length parameter on either side of
  // a knot. A turning point has zero derivative to avoid overshoot.
  function derivative(k,attr,tangent){
    if(k===0||k===route.length-1)return 0
    const before=route[k-1],at=route[k],after=route[k+1]
    const gradient=(p,q)=>(q[attr]-p[attr])/Math.hypot(q[0][0]-p[0][0],q[0][1]-p[0][1])
    const a=gradient(before,at),b=gradient(at,after)
    if(a*b<=0)return 0
    const bound=3*Math.min(Math.abs(a),Math.abs(b))/Math.hypot(1,1.45)
    const rate=Math.sign(a)*Math.min(bound,Math.abs(2*a*b/(a+b)))
    return rate*len*Math.hypot(1,tangent)
  }
  const start=slope(i),end=slope(i+1)
  return [[x,y,dx/len,dy/len],[len,start,end],[r,s,a,b],
    [derivative(i,1,start),derivative(i+1,1,end),derivative(i,2,start),derivative(i+1,2,end)]]
}
// Both extremities use the same filtered tube and slope accumulator.
// Emit the entire declaration and call site together when its layout changes.
export function veinPath(points,width='w',branch='branch'){
  const vec=values=>'vec'+values.length+'('+values.map(t=>t.toFixed(5)).join(',')+')'
  const calls=points.slice(1).map((_,i)=>
    '    footSpan(path,uv,pixel,'+width+','+branch+','+veinSpan(points,i).map(vec).join(',')+');')
  return '    vec4 path=vec4(0.);\n'+calls.join('\n')
}
const glslVec=values=>'vec'+values.length+'('+values.map(t=>t.toFixed(5)).join(',')+')'
// Calling footSpan once per segment emitted 86 copies of the tube solver into
// the fragment shader, which dominated driver compile time. Store each
// segment's constants in tables and walk them with one call site. The order
// and arithmetic match the unrolled version exactly.
function veinTables(){
  const basis=[],curve=[],shape=[],rates=[],owner=[]
  footVeinPaths.forEach(({points},p)=>{
    for(let i=0;i<points.length-1;i++){
      const span=veinSpan(points,i)
      basis.push(glslVec(span[0]));curve.push(glslVec(span[1]))
      shape.push(glslVec(span[2]));rates.push(glslVec(span[3]))
      owner.push(p)
    }
  })
  const visibility=footVeinPaths.map(p=>glslVec(p.visibility))
  const fine=footVeinPaths.map(p=>p.fine?'1.':'0.')
  const table=(type,name,list)=>`const ${type} ${name}[${list.length}]=${type}[${list.length}](${list.join(',')});`
  return [
    table('vec4','FOOT_VEIN_BASIS',basis),table('vec3','FOOT_VEIN_CURVE',curve),
    table('vec4','FOOT_VEIN_SHAPE',shape),table('vec4','FOOT_VEIN_RATES',rates),
    table('int','FOOT_VEIN_PATH',owner),table('vec4','FOOT_VEIN_VIS',visibility),
    table('float','FOOT_VEIN_FINE',fine)
  ].join('\n')
}
const footVeinCount=footVeinPaths.reduce((n,p)=>n+p.points.length-1,0)

export const footVeinGLSL=`
${veinTables()}
void footSpan(inout vec4 field,vec2 uv,float pixel,float w,float branch,vec4 basis,vec3 curve,vec4 shape,vec4 rates){
  vec2 q=uv-basis.xy;
  float u=dot(q,basis.zw),v=dot(q,vec2(-basis.w,basis.z));
  if(abs(v)>curve.x*.39+23.||u< -23.||u>curve.x+23.)return;
  // Partition the tube at its common tangent planes. A sample exactly
  // at a shared knot receives half from either side, avoiding a raised
  // bead where two rounded segment caps would otherwise overlap.
  vec2 along=(vec2(u,curve.x-u)+vec2(v,-v)*curve.yz)*inversesqrt(1.+curve.yz*curve.yz);
  vec2 cover=smoothstep(vec2(-1.6),vec2(1.6),along);
  if(cover.x*cover.y==0.)return;
  float t=clamp(u/curve.x,0.,1.);
  float h=t*(1.-t)*mix(curve.y,-curve.z,t);
  float slope=(1.-2.*t)*mix(curve.y,-curve.z,t)-t*(1.-t)*(curve.y+curve.z);
  // Correct the chord projection toward the actual nearest point.
  t=clamp(t+((u-curve.x*t)+slope*(v-curve.x*h))/(curve.x*(1.+slope*slope)),0.,1.);
  h=t*(1.-t)*mix(curve.y,-curve.z,t);
  vec2 delta=vec2(u,v)-curve.x*vec2(t,h);
  float blend=t*t*(3.-2.*t);
  vec2 radiusDepth=mix(shape.xz,shape.yw,blend)
    +t*(1.-t)*mix(rates.xz,-rates.yw,t);
  float radius=radiusDepth.x*w;
  float superficial=radiusDepth.y;
  // Fine branches can rise independently without making the main stem
  // thicker. Keep both ends buried and leave common tangent cuts intact.
  float weak=1.-smoothstep(.50,.86,superficial);
  superficial+=branch*weak*.46*smoothstep(.03,.44,superficial);
  radius*=1.-.15*branch;
  // A wider, weaker optical footprint survives after the surface crest
  // has disappeared. Unitless approximation to depth-dependent scattering.
  float coverDepth=1.-superficial;
  vec2 widths=vec2(1.25*radius+1.7+1.55*coverDepth,radius+.74+coverDepth);
  vec2 blurred=widths*widths+pixel*pixel;
  float dist2=dot(delta,delta);
  vec2 weight=widths*inversesqrt(blurred)*exp(-dist2/blurred);
  vec2 part=weight*(cover.x*cover.y*superficial)*vec2(.77,.21+.79*superficial);
  // Resolve the slope across the vessel in its local frame. Depth and
  // endpoint fades modulate the amplitude without raising seams at knots.
  vec2 radial=vec2(dot(delta,vec2(basis.z,-basis.w)),dot(delta,basis.wz));
  field+=vec4(part,(-2.*part.y/blurred.y)*radial);
}
float footRampSlope(float a,float b,float x){
  float t=clamp((x-a)/(b-a),0.,1.);
  return 6.*t*(1.-t)/(b-a);
}
vec3 footVessels(vec3 q,vec3 controls,float side,float pixel,vec2 style,vec2 variation,out vec2 gradient){
  float pattern=3.*style.x;
  vec4 blend=1.-smoothstep(vec4(0.),vec4(1.),abs(vec4(0.,1.,2.,3.)-pattern));
  vec2 uv=vec2(q.x,q.z-.47*(q.y-40.));
  float distal=1.-smoothstep(116.,165.,uv.y);
  float proximal=smoothstep(-12.,79.,uv.y);
  // Columns of warp are the gradients of the two warped coordinates.
  // Propagate both through the graph so a slanted vein catches the key
  // on the correct side, including under a reflected left/right chart.
  float dd=-footRampSlope(116.,165.,uv.y);
  float dp=footRampSlope(-12.,79.,uv.y);
  mat2 warp=mat2(1.,-.75*controls.x*dd,0.,1.-.8*controls.y*(dd*proximal+dp*distal));
  uv-=controls.xy*vec2(.25+.75*distal,.2+.8*distal*proximal);
  // Warp the entire graph together. Low frequency changes the course and
  // successive, weaker bands perturb local curvature without breaking joins.
  vec2 phase=vec2(side*2.71,side*1.42)+pattern*vec2(1.51,-2.09);
  // Keep the direction of the long channels. Short waves would put
  // equally prominent bends at every junction and crimp the highlights.
  float angle=.039*uv.y+.83*side;
  float swing=2.6*(blend.y-blend.z);
  warp[0]+=swing*(.039*cos(angle)*distal*warp[1]+vec2(0.,sin(angle)*dd));
  uv.x+=swing*sin(angle)*distal;
  angle=.05*uv.x+side;
  warp[1]+=3.4*blend.w*(-.05*sin(angle)*proximal*warp[0]+vec2(0.,cos(angle)*dp));
  uv.y+=3.4*blend.w*cos(angle)*proximal;
  vec2 wave=uv.yx*vec2(.056,.051)+uv*.021+phase;
  vec2 scale=vec2(2.6,2.1)*cos(wave);
  warp*=mat2(1.+.021*scale.x,.056*scale.x,.051*scale.y,1.+.021*scale.y);
  uv+=vec2(2.6,2.1)*sin(wave);
  wave=uv*vec2(.09,.076)-uv.yx*.096-phase.yx;
  scale=vec2(.68,.53)*cos(wave);
  warp*=mat2(1.+.09*scale.x,-.096*scale.x,-.096*scale.y,1.+.076*scale.y);
  uv+=vec2(.68,.53)*sin(wave);
  // Slant the network as a unit so forks remain connected.
  warp[0]+=1.85*variation.y*footRampSlope(54.,102.,uv.y)*warp[1];
  uv.x-=variation.y*(1.-1.85*smoothstep(54.,102.,uv.y));
  float branch=variation.x*smoothstep(2.,18.,uv.y)*(1.-smoothstep(63.,94.,uv.y));
  float w=controls.z*(1.+.095*sin(uv.x*.073-uv.y*.087+side));
  vec4 field=vec4(0.);
  vec4 path=vec4(0.);
  float gain=0.;
  int current=-1;
  for(int i=0;i<${footVeinCount};i++){
    int p=FOOT_VEIN_PATH[i];
    if(p!=current){
      // Combine distinct tributaries only after the contiguous tube has
      // been reconstructed. Absorption accumulates, relief blends smoothly.
      if(current>=0){
        path*=gain;
        field+=vec4(path.x,path.y*path.yzw);
      }
      path=vec4(0.);
      gain=dot(blend,FOOT_VEIN_VIS[p])*mix(1.,style.y,FOOT_VEIN_FINE[p]);
      current=p;
    }
    if(gain>.001)footSpan(path,uv,pixel,w,branch,FOOT_VEIN_BASIS[i],FOOT_VEIN_CURVE[i],FOOT_VEIN_SHAPE[i],FOOT_VEIN_RATES[i]);
  }
  if(current>=0){
    path*=gain;
    field+=vec4(path.x,path.y*path.yzw);
  }
  field.y=sqrt(field.y);\n  float depth=.83+.19*cos(.082*uv.x+.069*uv.y+side)+.10*sin(.153*uv.x-.047*uv.y);
  // Different sections of the circuit are superficial on the two feet.
  float buried=side>0.?footGauss((uv.x-158.)/16.)*footGauss((uv.y-110.)/22.):
                       footGauss((uv.x-115.)/14.)*footGauss((uv.y-93.)/22.);
  // Suppress the opposite margin and bury short spans of the network.
  // A deeper vessel loses relief much faster than it loses coloration.
  float across=smoothstep(119.,176.,uv.x);
  float dominant=mix(1.-across,across,blend.z);
  float flank=mix(1.,.53+.62*dominant,blend.y+blend.z);
  float burial=footGauss((uv.y-74.+11.*sin(.18*uv.x+pattern))/13.);
  depth*=mix(1.-.77*buried,flank*(1.-.48*burial),1.-blend.x);
  // Expose a short crest on the inner instep and let the lower part
  // disappear under the skin before the knuckles.
  float crest=footGauss((uv.y-60.-side*6.)/36.);
  depth=mix(depth,.78+.34*crest+.105*sin(.11*uv.x+.074*uv.y+side),blend.y);
  // A steeply pointed ankle stretches the proximal chart along the shin.
  // Sink the relief before that bend, leaving some diffuse color visible.
  depth=min(depth,1.18)*mix(.16,1.,smoothstep(-6.,31.,uv.y));
  // Chain rule for the square root of the sum of squared path heights.
  gradient=warp*field.zw*(depth*depth/max(.0001,field.y));
  return vec3(field.xy*vec2(.25+.78*depth,depth*depth),depth);
}
`
