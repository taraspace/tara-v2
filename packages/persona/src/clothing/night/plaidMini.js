import {plaidContour} from './plaidMini-waist.js'

const cloth=(name,fit={})=>({
  name,fabric:'woven',color:'#141311',fit,
  material:{roughness:.89,weaveTiling:17,weaveContrast:.14,weaveNormalStrength:.57,
    stripeColor:'#c9c0b6',stripeWidth:5,mapScale:12.5}
})
export const regions={
  whole:cloth('Whole',{length:100,ease:0}),
  pleats:cloth('Knife pleats',{roundness:55}),
  waistband:cloth('Waistband',{height:50})
}

export function inkPlaid(item){
  for(const region of Object.values(item.regions))
    Object.assign(region.material,{color:'#0c0f12',stripeColor:'#e6e9eb',stripeWidth:3,weaveContrast:.15})
}

// Four narrow lines per check, a pair on each side of the dark register.
// A wider yarn bundle also fills the space between the two adjacent lines.
// Integrate a stripe through the pixel footprint so even a thin thread
// retains its share of the dye as the camera pulls away.
const sett=/* glsl */`
vec2 settCount(vec2 d,float width){
  return floor(d)*width+min(fract(d),vec2(width));
}
vec2 settBand(vec2 d,float r,vec2 px){
  return (settCount(d+r+.5*px,2.*r)-settCount(d+r-.5*px,2.*r))/px;
}
vec2 settPair(vec2 d,float gap,float r,vec2 px){
  return settBand(d-gap,r,px)+settBand(d+gap,r,px);
}
`
const tartan=/* glsl */`
if(g_kind==FAB_WOVEN&&!g_colorMapSet){
  // Compensate for the side bias between straight grain panels as
  // the weft turns under the hanging edge. Keep the needle line level.
  float angle=(vFabricUV.x*12.5-.5)*(6.2831853/20.);
  float bias=sin(angle)*sin(angle);
  float swing=.005*bias*max(cos(angle),0.);
  vec2 q=(mapUV+vec2(-sc,cc)*swing*g_mapScale)*vec2(1.,1.35);
  // A yarn carries its own variation down a run before winding into
  // the next check. Filter the dye mottling separately from the fibres.
  vec2 dye=clothUV*vec2(184.,91.);
  vec2 root=floor(dye),a=smoothstep(vec2(0.),vec2(1.),fract(dye));
  float wool=mix(mix(clothRandom(root),clothRandom(root+vec2(1.,0.)),a.x),
                 mix(clothRandom(root+vec2(0.,1.)),clothRandom(root+1.),a.x),a.y)-.5;
  wool*=clothResolved(dye);
  vec2 px=max(vec2(.003),sqrt(dFdx(q)*dFdx(q)+dFdy(q)*dFdy(q)));
  // Checks follow the yarn. Allow slight skew between loom passes.
  q+=.008*wool+.004*sin(9.7*q.yx+sin(q+q.yx))+.002*sin(23.*q.xy+17.*q.yx);
  vec2 cell=fract(q+vec2(0.,.641));
  float width=clamp(.0071*g_stripeWidth,.006,.048);
  // Short pale floats catch light along the centre of each yarn
  // bundle. The guard lines are narrower, with a different twist.
  vec2 lines=settPair(cell,.062,width,px)+settPair(cell,.151,width*.86,px);
  vec2 floats=settPair(cell,.061,width*.45,px)+settPair(cell,.148,width*.39,px);
  vec2 bundle=settPair(cell,.106,.085,px)*width;
  vec2 wash=settPair(cell,.259,.082,px+.022);
  vec2 pin=settBand(cell-.5,.011,px);
  vec2 edgeYarn=settPair(cell,.189,.009,px)+settPair(cell,.029,.006,px);
  vec2 thread=.159*lines+.778*floats+bundle*1.75+wash*max(0.,6.35*width-.13)+.083*pin;
  thread+=edgeYarn*(.207+.3*wool);
  // The weft is brushed out between the outer guard lines.
  float brush=smoothstep(.019,.038,width);
  thread.y=mix(thread.y,.79*thread.y+.067*settBand(cell,.176,px).y,brush);
  float twill=dot(clothUV,vec2(1.,-1.))*g_weaveTiling*35.+.18*wool;
  float pick=.50+.42*cos(twill*6.2831853)*(1.-smoothstep(.16,.67,fwidth(twill)));
  vec2 yarn=clothUV*vec2(333.,244.);
  float slub=(clothRandom(floor(yarn))-.5)*clothResolved(yarn);
  float fleck=(clothRandom(floor(2.7*yarn.yx))-.5)*clothResolved(2.7*yarn.yx);
  float nap=.4*sin(342.*clothUV.x+sin(123.*clothUV.y))+.6*cos(296.*clothUV.y);
  float light=clamp(mix(thread.x,thread.y*.60,pick),0.,1.);
  diffuseColor.rgb=mix(diffuseColor.rgb,g_stripeColor,light);
  diffuseColor.rgb*=max(.14,1.+g_weaveContrast*(slub*3.98+fleck*3.15+.36*nap+3.3*wool));
  diffuseColor.rgb*=1.-.72*smoothstep(.14,.81,vOcclusion);
  diffuseColor.rgb+=(.006+.046*sqrt(diffuseColor.rgb))*pow(grazing,3.4)*(1.-vOcclusion);
  // A lockstitch follows the turn-up. The thread sits in a shallow
  // channel and dips into the cloth at each needle entry.
  float hem=vFabricUV.y-.006;
  float aaHem=max(.00005,fwidth(hem));
  float stitch=vFabricUV.x*350.;
  float needle=abs(fract(stitch)-.5);
  float crown=1.-smoothstep(.28,.44,needle);
  float sewn=mix(.67,crown,1.-smoothstep(.23,.63,fwidth(stitch)));
  float seam=clamp((hem+.00021)/aaHem+.5,0.,1.)-clamp((hem-.00021)/aaHem+.5,0.,1.);
  diffuseColor.rgb=mix(diffuseColor.rgb,diffuseColor.rgb*(.29+.38*sewn)+.006*sewn,seam);
}
`

export function finish(material){
  const fabric=material.onBeforeCompile
  material.onBeforeCompile=shader=>{
    fabric(shader)
    shader.fragmentShader=sett+shader.fragmentShader
      .replace('#include <lights_physical_fragment>',`#include <lights_physical_fragment>
        if(g_kind==FAB_WOVEN&&!g_colorMapSet)material.specularColor*=.21;
      `)
      .replace('vec2 yarnUV=clothUV*',tartan+'\nvec2 yarnUV=clothUV*')
  }
  material.customProgramCacheKey=()=> 'humanoit-mini-tartan-v3'
}

const {sin,cos,PI}=Math
const blend=t=>{t=Math.max(0,Math.min(1,t));return t*t*(3-2*t)}

// One knife pleat in section. After the ridge the cloth doubles back below
// the visible face and rounds over a second crease before the next panel.
// Entries are angular travel, relief in mm, seam shade and grain coordinate.
const fold=[
  [0,-6,.94,0],[.055,-4.2,.81,.055],[.14,-2.5,.48,.14],[.235,-.6,.19,.235],[.4,1.4,.04,.4],
  [.59,2.6,0,.59],[.76,4,0,.76],[.88,5.1,0,.88],[.952,6.15,0,.952],
  [.99,6.25,0,.99],[1.02,6.1,0,1.02],[1.035,5.2,.14,1.04],
  [1.031,4,.55,1.065],[.956,.4,.93,1.13],[.872,-4.3,.97,1.2],
  [.856,-7.2,.86,1.225],[.864,-8.9,.9,1.25],[.887,-9,.95,1.27],[.953,-7.8,.99,1.34]
]
const repeats=24

export function cut(b,body,frame,item){
  const {whole,pleats,waistband}=item.regions
  const at=plaidContour(body,frame,b.waist),mm=at.unit
  const ease=whole.fit.ease*.48
  const length=whole.fit.length
  const depth=.45+pleats.fit.roundness*.01
  const height=34+.25*(waistband.fit.height-50)
  const lines=repeats*fold.length
  // Wrap the turned hem around the return, where the outward normal
  // points back at the wearer. A radial inset would pierce the ridge.
  const hemNormal=fold.map(([x],i)=>{
    const [prev,h0]=fold[(i+fold.length-1)%fold.length]
    const [next,h1]=fold[(i+1)%fold.length]
    const dx=(next-prev+(!i||i===fold.length-1?1:0))*52
    const dr=(h1-h0)*depth
    const n=Math.hypot(dx,dr)
    // A shallower crease leaves less room behind the return. Reduce
    // the thickness locally as the two sides approach each other.
    const scale=(x>.83&&i>7 ? .37 : 1)*Math.min(1,depth*depth)/n
    return [dx*scale,-dr*scale]
  })
  // Press the two sides in opposition. A single unbroken face joins
  // both banks at the centre front and centre back of the skirt.
  const axis=4,origin=fold[axis][0]
  let last
  function row(name,v,edge=0,lip=0,shade=0){
    const band=name==='waistband'
    const open=blend((v-.055)/.77)
    const release=blend((v-.28)/.61)
    const swing=blend((v-.69)/.31)
    const flare=blend((v-.795)/.205)*blend((depth-.57)/.33)
    const gather=band?0:blend(v/.24)*(.59+.41*open)
    const start=b.positions.length/3
    for(let i=0;i<=lines;i++){
      const side=i<lines/2?-1:1
      const index=Math.abs(i-lines/2)+axis, j=index%fold.length
      const [step,r,ao,grain]=fold[j]
      const k=Math.floor(index/fold.length)
      // The hidden return opens gradually from the stitched upper section.
      const tied=(grain-origin)/1.4
      const phase=side*2*PI*(k+tied)/repeats
      const billow=.48*cos(10*phase+.1)+.29*sin(7*phase+.4)+.23*cos(4*phase)
      // Each pressed return opens by a slightly different amount
      // below the seat, exposing a narrow sliver of its underside.
      const spread=flare*(.34+.16*cos(7*phase+.41)+.12*sin(11*phase))
      const u=side*(k+tied+gather*(1-spread)*(step-origin-tied))
        +open*(.023*cos(5*phase)+.038*sin(8*phase))
      const turn=2*PI*u/repeats+swing*(.013*sin(3*phase+.7)+.007*cos(7*phase))
      const a=turn-.098*sin(2*turn)+open*(.005*sin(3*turn)-.004*sin(7*turn))
      const s=sin(a),c=cos(a)
      const top=51+8*c+1.1*cos(2*a)
      const hem=375-13*s*s+6*c+1.65*cos(5*a)+1.35*sin(4*a)
      const h=top+height+v*(hem-top-height)*(length*.01)+edge
      // Level the lower edge across each return on its curved sweep,
      // including the cloth doubled under the raised ridge.
      const hang=.84*c+.16*cos(phase-.098*sin(2*phase))
      const front=Math.max(hang,0)
      const lift=blend((front-.925)/.075)*blend((r-.75)/5.5)
      const drop=380+6*hang+20*front*front+1.6*billow+.07*r-3.8*lift-5*s**6
      const fall=release*(drop-hem)
      const heightMm=h+fall*(length*.01)
      const {x,z}=at(a,h*mm)
      const rolling=open*(2*cos(5*a)+1.7*sin(3*a))
        +release*(2.6*billow+1.6*sin(6*a+.8))
      const [radial,lateral]=v===1?hemNormal[j]:[1,0]
      // Ease the underside of the return over the wearer before the
      // lower edge clears the seat and has room to unfold completely.
      const room=Math.min(release,blend((h-215)/105))
      const relief=r<0?r*(.59+.41*room):r
      const offset=mm*(ease+relief*gather*depth*(1+release*(.2+.17*billow))+rolling+lip*radial)
      const shift=i===0||i===lines||i===lines/2?0:mm*lip*lateral*side
      // Below the waistband the side seams stay pressed over the hip.
      // Release them to the full sweep as the hem falls free of the seat.
      const press=6.1*blend((h-122)/93)*blend((355-h)/130)+1.8*blend((h-235)/54)*blend((350-h)/48)
      const cinch=mm*(8*blend((113-heightMm)/68)+press*s**8)
      // Turn the leading folds back under the skirt as the last
      // few centimetres lose their outward tension below the thighs.
      const turnIn=blend((v+edge*.0033-.86)/.222)*blend((h-285)/65)
      const sweep=mm*(3.2*blend((h-275)/85)+16*turnIn*blend((c-.50)/.44))
      const vRest=(1-v)*(.330-height*.001)*length*.01-edge*.001
        +(v-release)*.00085*(drop-hem)+gather*(1-v)*.00051*(billow+.14*r+1.3*cos(4*a))
      // Register each check on the pressed face and continue it down
      // the folded return. Both edges meet on the 20th check at the back.
      const exposed=Math.min(grain,1.08)*.86+.2225*Math.max(0,grain-1.08)
      const weave=tied+gather*(exposed-origin*.86-tied)
      const uRest=(.5+side*(k+weave)*20/repeats+.011*sin(3*phase+.5)+.018*sin(phase*7))/12.5
      const id=b.vertex(name,[x+(offset-cinch)*s+shift*c,b.waist-heightMm*mm,z+offset*c-shift*s-sweep],uRest,vRest)
      const valley=blend((.47-step)/.385)
      b.occlusion[id]=Math.min(.98,(ao+(.45+.17*billow)*valley)*gather+shade)
      if(i&&last!=null)b.quad(last+i-1,start+i-1,start+i,last+i)
    }
    last=start
  }
  // Rounded waistband facing, recessed stitch rows and a lower turned hem.
  for(const [h,r,oc] of [
    [-height+8,-1,.48],[-height+.8,-1,.2],[-height,0,.07],[-height,1,.02],
    [-height+.85,1.65,0],[-height+2,1.55,0],[-height+2.55,1.2,.17],
    [-height+3.1,1.55,0],[-height*.55,1.5,0],[-3,1.55,0],[-2.5,1.2,.16],
    [-1.9,1.55,0],[-.7,1.6,0],[0,1,.03],[0,0,.28]
  ])row('waistband',0,h,r,oc)
  last=null
  row('pleats',0,0,0,.35)
  row('pleats',0,2,.25,.09)
  // Reserve room above the facing even for shortened cuts.
  const lastRow=Math.min(23/24,1-3.6/length)
  for(let j=1;j<24;j++)row('pleats',lastRow*j/23)
  for(const [h,r,oc] of [
    [-6.8,.1,0],[-6,-.26,.1],[-5.2,.16,0],[-1.1,.28,0],[-.3,0,.01],
    [0,-.72,.07],[-.36,-1.59,.25],[-1.5,-1.86,.32],[-6,-1.88,.42]
  ])row('pleats',1,h,r,oc)
}
