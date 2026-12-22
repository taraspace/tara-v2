// The optional normal atlas uses Sakura Rabbit's Stocking Tears artwork.
// Each band wraps around a local axis. Its two rows belong to the negative
// and positive sides, respectively. All distances here are rest millimetres.
const bands=[
  {x:2,other:8,from:47,to:177,slack:.036},     // ankle
  {x:-25,other:19,from:370,to:610,slack:.005}, // knee
  {x:-32,other:33,from:666,to:862,slack:.003}, // thigh
  {x:30,other:21,from:-209,to:-94,slack:.009}  // toes, along -Z
]

// Two power curves fitted to editor response samples. Each strain is
// normalized by the level where its response stops increasing.
const gather={limit:.29681249,power:.72}
const stretch={limit:.087566666,power:1.26}
const release={wale:[.002,.092],extension:[.035,.22],lift:[.001,.014]}

function retained(value,range){
  const t=Math.max(0,Math.min(1,(range[1]-value)/(range[1]-range[0])))
  return t*t*(3-2*t)
}

export function sampleStockingFolds(out,settings,x,y,z,shortening,elongation,wale,lift){
  out.x=out.y=0
  const map=settings.wrinkleMap
  if(!map)return
  const height=Math.abs(y),toe=height<65&&z>94
  const zone=toe?3:height<270?0:height<630?1:2
  const band=bands[zone],axial=toe?-z:height
  if(axial<=band.from||axial>=band.to)return
  const cover=retained(wale,release.wale)*retained(elongation,release.extension)*retained(lift,release.lift)
  if(!cover)return

  const slack=settings.baseWrinkleMap?0:band.slack
  const strain=slack+Math.max(shortening,-.5*wale)
  const drape=Math.min(1,strain/gather.limit)**gather.power
  const pull=Math.min(1,elongation/stretch.limit)**stretch.power
  const boost=Math.min(1,Math.max(1.5*drape,pull))*settings.tensionNormalBoost
  const gain=cover*settings.wrinkleStrength*drape*(1+boost)/(2*127)

  const dx=x-Math.sign(y)*band.x,dy=(toe?height:z)-band.other
  const angle=Math.atan2(dx,dy)/(2*Math.PI)
  const row=zone*2+(y<0?0:1)
  const index=map.offset(.5+angle,(row+(axial-band.from)/(band.to-band.from))/8)
  out.x=(map.data[index]-128)*gain
  out.y=(map.data[index+1]-128)*gain
}

// Generate both atlas and response constants from the export calibration.
const charts=bands.map(b=>`vec4(${b.x}.,${b.other}.,${b.from}.,${b.to-b.from}.)`)
export const stockingFoldsGLSL=/* glsl */`
#ifdef CLOTH_STOCKING_FOLDS
const vec4 foldCharts[4]=vec4[4](${charts.join(',')});
const vec4 foldSlack=vec4(${bands.map(b=>b.slack).join(',')});

vec2 stockingFolds(float shortening,float elongation,float liftM){
  if(!g_wrinkleMapSet)return vec2(0.);
  float h=abs(vAnkleRest.y);
  bool toe=h<65.&&vAnkleRest.z>94.;
  int zone=toe?3:h<270.?0:h<630.?1:2;
  // Static chart selection keeps neighboring fragments on the same
  // mip at the ankle seam on Metal-backed WebGL.
  vec4 band=toe?foldCharts[3]:h<270.?foldCharts[0]:h<630.?foldCharts[1]:foldCharts[2];
  float side=step(0.,vAnkleRest.y);
  float t=((toe?-vAnkleRest.z:h)-band.z)/band.w;
  vec2 radial=vec2(vAnkleRest.x,toe?h:vAnkleRest.z)-band.xy*vec2(sign(vAnkleRest.y),1.);
  float angle=dot(radial,radial)>0.?atan(radial.x,radial.y):0.;
  vec2 uv=vec2(.5+angle/6.28318530718,(2.*float(zone)+side+clamp(t,0.,1.))/8.);
  // A quad straddling the back seam takes the short arc around the axis.
  // Capture gradients before rejecting individual fragments.
  vec2 dx=dFdx(uv),dy=dFdy(uv);
  dx.x-=round(dx.x);
  dy.x-=round(dy.x);
  if(t<=0.||t>=1.)return vec2(0.);

  float cover=(1.-smoothstep(${release.wale.join(',')},vWaleStrain))
             *(1.-smoothstep(${release.extension.join(',')},elongation))
             *(1.-smoothstep(${release.lift.join(',')},liftM));
  if(cover==0.)return vec2(0.);
  float slack=g_baseWrinkleMapSet?0.:foldSlack[zone];
  vec2 strain=vec2(slack+max(shortening,-.5*vWaleStrain),elongation);
  vec2 load=clamp(strain/vec2(${gather.limit},${stretch.limit}),0.,1.);
  vec2 response=pow(load,vec2(${gather.power},${stretch.power}));
  float boost=min(1.,max(1.5*response.x,response.y))*g_tensionNormalBoost;
  vec2 yarn=textureGrad(g_wrinkleMap,uv,dx,dy).rg*255.-128.;
  return yarn*(cover*g_wrinkleStrength*response.x*(1.+boost)/(2.*127.));
}
#endif
`
