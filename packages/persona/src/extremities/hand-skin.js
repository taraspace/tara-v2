import {handVeinGLSL} from './hand-veins.js'
import {handColorGLSL} from './hand-color.js'

// vFoot* also carries the hand chart above the ankle. The values come from
// the bind mesh, so both pigment and relief move with articulated fingers.
export const handSkinGLSL=`
${handColorGLSL}
${handVeinGLSL}
// Split dense capillary color into the surface tint and the extra
// attenuation on a grazing path through the flushed tissue.
float handBloodDepth=0.;
float thumbDensity=0.;
void handSkin(inout SkinSample s,vec3 p){
  vec2 uv=vFootVein.xy;
  float pixel=.55*length(fwidth(uv));
  if(p.y<.45||abs(p.x)<.22||dot(abs(vFootField)+abs(vFootRelief)+abs(vFootStyle),vec4(1.))<.00001)return;
  float luma=dot(s.pigment,vec3(.2126,.7152,.0722));
  s.pigment=max(vec3(.0),mix(vec3(luma),s.pigment,1.+.77*vFootRelief.w))*exp2(vFootRelief.z);
  s.pigment*=exp(vFootRelief.y*handUndertone);
  // Capillary color is strongest beside and just beyond a joint. Pigment
  // variation changes its density without drawing a continuous red band.
  float fleck=clamp(2.5*s.variation.x-1.4*s.variation.y,-1.,1.);
  float cloud=clamp(1.7*s.variation.y+.87*s.variation.x,-1.,1.);
  float warm=clamp(vFootField.x,-1.,4.5)*(1.+.31*vFootField.y*fleck);
  handBloodDepth=.84*max(0.,warm-.91);
  warm-=handBloodDepth;
  vec3 transmission=max(0.,warm-1.)*vec3(.06,0.,-.055);
  s.pigment*=exp(warm*handBlood+transmission+vFootField.y*(cloud*vec3(.107,.146,.153)+fleck*vec3(.018,-.046,-.035)));
  float shine=vFootField.w*(1.+.19*fleck);
  s.rough=clamp(s.rough-.124*shine,.16,.96);
  s.oil=clamp(s.oil+.24*shine,0.,.94);
  thumbDensity=max(0.,-vFootStyle.w);
  handVessels(s,uv,sign(p.x),pixel,vFootVein.w,max(vec4(0.),vFootStyle.xzyw));
  // The coarse mesh raises the whole joint. Resolve the smaller radius
  // of the extensor hood between adjacent vertex rings as a height field.
  // Both slopes converge on the shaft instead of leaving a hard step.
  float hood=max(0.,-vFootVein.w);
  if(hood>0. && pixel<4.){
    float d=vFootVein.z;
    float shoulder=sqrt(d*d+21.5)-sqrt(d*d+1.+.38*pixel*pixel);
    s.height+=4.3*shoulder*hood*(1.-smoothstep(1.8,4.,pixel));
  }
  float crease=vFootField.z;
  if(crease>.005&&pixel<1.5){
    float d=vFootVein.z+.19*fleck;
    float fold=footGauss(d/.59)+.43*footGauss((d+2.65+.26*cloud)/.46);
    float depth=crease*fold*(1.-smoothstep(.4,1.5,pixel));
    s.height-=1.1*depth;
    s.pigment*=1.-.13*depth;
  }
}
`
