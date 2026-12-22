import {cell} from '../contact.js'
import {headwearGLSL} from '../headwear.js'
import {scalpProjectionGLSL} from '../scalp-field.js'
import {N} from '../curves.js'
import {rootPigmentGLSL} from '../root-pigment.js'
import {blockSize,blocksPerFiber} from './view-bins.js'
import {hairGLSL} from './optics.js'
import {supportGLSL,spanGLSL} from './support.js'
import {bendGLSL} from './contact-bends.js'

// local xyz = offset along the width, depth and length of the cross section.
// Share the exact same deformation for core, fringe, shadows and fine hairs.
const deform=`
uniform sampler2D framesMap,skinRadius;
uniform highp sampler3D bodyField;
uniform bool checkBody,checkScalp;
uniform vec3 skinOrigin,fieldOrigin,fieldSize;
${headwearGLSL}

vec3 unitOr(vec3 v,vec3 fallbackAxis){
  float d=dot(v,v);
  return d>1.e-14?v*inversesqrt(d):fallbackAxis;
}

${supportGLSL}
#ifdef GAME_POSE
// The baked clip has its own support for each posed key. Referencing
// the static editor field here would also require an unbound 3D sampler.
vec3 drape(vec3 p){return checkSupport?drapeMoving(p):p;}
#else
float gap(vec3 q){return (textureLod(bodyField,q,0.).r*255.-128.)*.0005;}
vec3 drape(vec3 p){
  if(checkSupport)return drapeMoving(p);
  if(!checkBody||p.y>1.53)return p;
  vec3 h=1./fieldSize;
  for(int pass=0;pass<3;pass++){
    vec3 q=((p-fieldOrigin)/${cell}+.5)*h;
    if(any(lessThan(q,h))||any(greaterThan(q,1.-h)))break;
    float d=gap(q);
    if(d>=.0059)break;
    vec3 g=vec3(gap(q+vec3(h.x,0,0))-gap(q-vec3(h.x,0,0)),
                gap(q+vec3(0,h.y,0))-gap(q-vec3(0,h.y,0)),
                gap(q+vec3(0,0,h.z))-gap(q-vec3(0,0,h.z)));
    float r=length(g);
    p+=r<1.e-6?vec3(0,.012,0):g/r*min(.025,(.006-d)*min(1.4,.012/r));
  }
  return p;
}
#endif
${scalpProjectionGLSL}
vec3 clearSurface(vec3 p,float station){
  if(station<.5)return p;
  p=drape(p);
  vec3 r=p-skinOrigin;
  float len=length(r);
  if(!checkScalp||len>.2||len<1.e-6||r.y<-.135)return p;
  float clearance=mix(.00055,.0028,smoothstep(0.,4.,station));
  return projectScalp(p,r,len,clearance);
}
vec3 deformed(vec4 point, int lock, out mat3 basis){
  #ifdef GAME_POSE
  vec3 center,widthAxis;
  samplePose(lock,int(point.w),center,basis,widthAxis);
  vec3 p=center+widthAxis*point.x+basis[1]*point.y+basis[2]*point.z;
  #else
  ivec2 texel=ivec2(int(point.w)*3,lock);
  vec4 n=texelFetch(framesMap,texel,0);
  vec4 b=texelFetch(framesMap,texel+ivec2(1,0),0);
  vec4 t=texelFetch(framesMap,texel+ivec2(2,0),0);
  basis=mat3(cross(b.xyz,t.xyz),b.xyz,t.xyz);
  vec3 p=vec3(n.w,b.w,t.w)+n.xyz*point.x+b.xyz*point.y+t.xyz*point.z;
  #endif
  return clearSurface(p,point.w);
}
`

const common=`
${hairGLSL}
uniform vec3 tint,accent,sun;
uniform vec4 finish;
uniform float power,density;
uniform bool showLocks;
vec3 palette(float id){
  return .52+.45*cos(id*2.39996+vec3(0.,2.1,4.2));
}
`
const pigment=`
${rootPigmentGLSL}
uniform sampler2D arcMap;
uniform vec2 rootSpan;
uniform vec3 rootDye;
vec3 pigment(float t,float weight,int id,int j,float bend,float seed){
  // Negative span preserves the original accent ramp. With guide paint,
  // unpack both the length and accent from the existing weight channel.
  if(rootSpan.x<0.)return mix(tint,accent,weight*smoothstep(.14,.44,t));
  vec2 span=rootSpan;
  if(weight<0.){
    float code=-weight-1.;
    span.x=floor(code/4096.)*(.12/4095.);
    weight=mod(code,4096.)/4095.;
  }
  if(span.x==0.)return mix(tint,accent,weight);
  float arc=texelFetch(arcMap,ivec2(j,id),0).r;
  if(bend>0.)arc=mix(arc,texelFetch(arcMap,ivec2(max(0,j-1),id),0).r,.5*bend);
  float grow=hairGrowth(span,arc,float(id),seed);
  return hairPigment(tint,accent,weight,rootDye,grow);
}
`
const attributes=`
attribute float lockId;
attribute vec4 path;
attribute vec3 strip;
varying vec2 ribbon;
varying vec2 texcoord;
`
const cardVaryings=`
varying vec3 illumination;
varying vec4 materialData;
varying float backing,residual;
`
export const cardVertex=`
${deform}
${attributes}
${cardVaryings}
${common}
${pigment}
uniform sampler2D visibilityMap,sheenMap;
#ifdef SECTIONS
uniform sampler2D represented;
#endif
#ifdef GAME_POSE
attribute vec3 bakedTangent;
#else
attribute vec4 prevPath,nextPath;
#endif
attribute vec3 rail;
attribute float dyeWeight;
void main(){
  int id=int(lockId);
  mat3 basis,tmp;
  vec3 p=deformed(path,id,basis);
  #ifndef GAME_POSE
  vec3 p0=deformed(prevPath,id,tmp);
  vec3 p1=deformed(nextPath,id,tmp);
  #endif
  vec4 mv=modelViewMatrix*vec4(p,1.);
  gl_Position=projectionMatrix*mv;
  vec3 v=isOrthographic?vec3(0,0,1):normalize(-mv.xyz);
  vec3 l=mat3(viewMatrix)*sun;
  mat3 frame=mat3(modelViewMatrix)*basis;
  vec3 width=unitOr(frame*rail,frame[0]);
  vec3 radial=unitOr(mat3(modelViewMatrix)*vec3(p.x,max(.0,p.y-1.61),p.z-.01),frame[1]);
  #ifdef GAME_POSE
  vec3 dir=unitOr(frame*bakedTangent,frame[2]);
  #else
  vec3 dir=unitOr(mat3(modelViewMatrix)*(p1-p0),frame[2]);
  #endif
  vec3 tangent=unitOr(mix(frame[2],dir,.56),frame[2]);
  vec4 vis=texelFetch(visibilityMap,ivec2(int(path.w),id),0);
  float reach=hairDirectionalVisibility(vis,l,frame[0],frame[1]);
  vec4 silk=texelFetch(sheenMap,ivec2(int(path.w),id),0);
  tangent=hairSheenTangent(silk,frame,tangent);
  reach=hairSheenVisibility(silk,reach);
  // Evaluate the broad lobes once at each deformed rail station. The
  // atlas can still tilt a highlight within a lock. The signed slope of
  // the longitudinal lobe is proportional to -h * dh/d(width).
  #ifdef SECTIONS
    // A station on a block boundary sees the average of its two spans.
    // Remove that share from the card to avoid doubling the fringe.
    int q=int(path.w);
    float incoming=texelFetch(represented,ivec2(max(q-1,0)/${blockSize},id),0).r;
    float outgoing=texelFetch(represented,ivec2(min(q,${N-2})/${blockSize},id),0).r;
    float missing=1.-.5*(incoming+outgoing);
    // Even a fully exposed section only supplies the real fine hairs.
    // Preserve the virtual children carried by the atlas on thin locks.
    float shaft=smoothstep(.19,.43,strip.z);
    residual=mix(missing*missing,.48+.52*missing,shaft);
  #else
    residual=1.;
  #endif
  float seed=fract(.61803399*lockId);
  illumination=hairLighting(pigment(strip.z,dyeWeight,id,int(path.w),0.,.5),tangent,radial,v,l,
    finish.y,finish.z,finish.w,strip.z,seed,silk.b,.5,reach);
  vec3 h=.5*(l+v);
  float slope=-dot(h,tangent)*dot(h,width-tangent*dot(tangent,width));
  materialData=vec4(lockId,dot(radial,v),clamp(4.*slope,-1.,1.)*finish.y,seed);
  // The rear part and nape have very few overlapping layers. Preserve
  // their optical mass when replacing the full groom by selected fibers.
  // Bind in rest space so a swing cannot change a lock's coverage.
  backing=smoothstep(.004,.073,-position.z)*(1.-smoothstep(.055,.125,abs(position.x)));
  texcoord=uv;ribbon=strip.xy;
}
`

export const cardFragment=`
${common}
${cardVaryings}
uniform sampler2D coverageMap,flowMap;
uniform float opticalScale;
varying vec2 texcoord;
varying vec2 ribbon;
float strandRandom(float x){
  float v=fract(x*.1031);
  v*=v+33.33;
  return fract(v*(v+v));
}
float grain(float u){
  float i=floor(u);
  return mix(strandRandom(i),strandRandom(i+1.),smoothstep(.06,.94,fract(u)))-.5;
}
void main(){
  vec4 data=texture2D(coverageMap,texcoord);
  vec4 flow=texture2D(flowMap,texcoord);
  // Break up the low-frequency coverage with fine flow-aligned grain.
  // Attenuate above Nyquist instead of letting it crawl during motion.
  float u=ribbon.x*ribbon.y+materialData.w*99.;
  float footprint=fwidth(u);
  float stripe=grain(u)*(1.-smoothstep(.55,1.3,footprint))+
      .85*grain(.38*u)*(1.-smoothstep(1.35,3.,footprint))+
      .46*grain(.13*u)*(1.-smoothstep(3.,7.,footprint));
  float edge=min(ribbon.x,1.-ribbon.x);
  float weight=smoothstep(0.,.19-.10*backing,edge)*smoothstep(0.,.018,data.g);
  // Suppress the reverse curtain where two layers coincide in projection.
  // Leave loose tips visible through gaps in the foreground.
  float facing=materialData.y;
  weight*=mix(.32+.68*smoothstep(-.52,.08,facing),1.,smoothstep(.58,.91,data.g));
  float opacity=hairCoverage(min(data.r,254./255.),data.g,flow.a,density*opticalScale*residual)*weight;
  // Resolve solid interiors with depth even on single-sample targets.
  // Smoothly approach opacity one at the transition into the core.
  const float opaqueAt=.92;
  #ifdef SOLID
    if(opacity<opaqueAt)discard;
    opacity=1.;
  #else
    if(opacity>=opaqueAt)discard;
    // Additional blended layers stay out of the opaque depth pass.
    float fill=backing*(1.-smoothstep(.68,.99,data.g));
    #ifdef SECTIONS
      float shaft=smoothstep(.19,.39,data.g)*(1.-smoothstep(.68,.89,data.g));
      opacity=1.-pow(1.-opacity,1.+.45*fill+.90*shaft);
    #else
      opacity=1.-pow(1.-opacity,1.+3.4*fill);
    #endif
    if(opacity<.003)discard;
    // Fine grain must never promote isolated texels to depth writers.
    opacity+=opacity*(1.-opacity)*stripe*.71;
    opacity=mix(opacity,1.,smoothstep(.84,opaqueAt,opacity));
  #endif
  float tilt=materialData.z*(flow.r-.5)*flow.b;
  vec3 c=illumination*(1.+.035*(data.b-.5)+.18*(data.a-.5)+.065*(flow.a-.5)+.32*tilt);
  gl_FragColor=vec4(showLocks?palette(materialData.x):c*power*max(.28,1.+.64*stripe),opacity);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`

export const detailVertex=`
${deform}
${common}
${pigment}
#ifdef SECTIONS
${bendGLSL}
#else
${spanGLSL}
#endif
uniform sampler2D visibilityMap,sheenMap;
#ifdef GAME_POSE
uniform highp usampler2D detailPath;
uniform vec3 pathScale;
vec4 fineSample(ivec2 coord){
  uvec4 v=texelFetch(detailPath,coord,0);
  vec2 slope=vec2(float(v.w&255u),float(v.w>>8u));
  vec2 code=floor(slope*(2046./255.)+.5);
  return vec4((vec3(v.xyz)-32768.)*pathScale,code.x+2048.*code.y);
}
#else
uniform sampler2D detailPath;
vec4 fineSample(ivec2 coord){return texelFetch(detailPath,coord,0);}
#endif
uniform float viewportHeight,detailCount;
#ifdef SECTIONS
uniform sampler2D drawList,fiberInfo;
uniform float influence[8];
uniform float curveDetail;
uniform int detailStride;
vec3 decodeTangent(float bits){
  vec2 v=vec2(mod(bits,2048.),floor(bits/2048.))/1023.-1.;
  vec3 t=vec3(v,1.-abs(v.x)-abs(v.y));
  t.xy-=clamp(-t.z,0.,1.)*sign(t.xy);
  return normalize(t);
}
#else
attribute vec2 detail;
attribute float dyeWeight,spanEnd;
#endif
varying vec4 strandColor;
varying vec2 edgeRadius;
void main(){
  #ifdef SECTIONS
    int code=int(texelFetch(drawList,ivec2(gl_InstanceID%512,gl_InstanceID/512),0).r);
    int lane=code>>20;
    int section=(code&1048575)/8;
    int fiber=section/${blocksPerFiber};
    int start=(section%${blocksPerFiber})*${blockSize};
    int row=gl_VertexID/2;
    // Lane 0 uses the current zoom stride. Lanes 1 and 2 preserve a
    // sharp bend at distance. Lanes 3..6 can bend each span over cloth.
    // Lanes 7..8 interpolate the most curved visible sections up close.
    bool midpoint=false;
    if(lane>=3){
      start+=(lane>=7?lane-7:lane-3)*(2/detailStride);
      midpoint=row%2==1&&start+row/2<${N-1};
      row=(row+1)/2;
    }else if(lane>0)start+=(lane-1)*2;
    else row*=detailStride;
    int j=min(${N-1},start+row);
    vec4 info=texelFetch(fiberInfo,ivec2(fiber%256,fiber/256),0);
    vec2 detail=vec2(info.x,fract(info.y));
    float dyeWeight=info.z;
    int id=int(info.x);
    float radiusScale=info.y>=2.?.15:1.;
    ivec2 base=ivec2((fiber%8)*${N},fiber/8);
  #else
    float radiusScale=1.;
    int id=int(detail.x),row=gl_VertexID/2;
    int split=checkSupport && spanEnd>0.?int(spanEnd):${N};
    int j=min(${N-1},row>split?row-1:row);
    // Four centerlines per row, keeping this within WebGL2 texture limits.
    ivec2 base=ivec2((gl_InstanceID%4)*${N},gl_InstanceID/4);
  #endif
  mat3 basis,tmp;
  float bend=0.;
  #ifdef SECTIONS
    vec4 knot=fineSample(base+ivec2(j,0));
    vec3 p=deformed(vec4(knot.xyz,float(j)),id,basis);
    mat3 frame=mat3(modelViewMatrix)*basis;
    vec3 dir=normalize(frame*decodeTangent(knot.w));
    if(midpoint||(checkSupport&&j==${N-1})){
      vec4 q=fineSample(base+ivec2(j-1,0));
      vec3 p0=deformed(vec4(q.xyz,float(j-1)),id,tmp);
      if(checkSupport&&j==${N-1})p=guardTip(p,p0,info.w);
      if(midpoint){
        if(lane>=7){
          // Cubic Hermite at one half using the two baked tangents.
          // Neither endpoint moves. Clamp the bulge across hard folds.
          vec3 a=tmp*decodeTangent(q.w),b=basis*decodeTangent(knot.w);
          vec3 delta=p-p0;
          float len=length(delta);
          vec3 offset=(a-b)*min(.003,.125*len);
          p=clearSurface(.5*(p0+p)+curveDetail*offset,float(j)-.5);
          vec3 mid=1.5*delta-.25*len*(a+b);
          dir=unitOr(mat3(modelViewMatrix)*mid,dir);
          bend=1.;
        }else{
          vec3 chord=unitOr(mat3(modelViewMatrix)*(p-p0),dir);
          p=drapeSpan(p0,p,bend);
          dir=unitOr(mix(dir,chord,bend),dir);
        }
      }
    }
  #else
    vec3 p=deformed(texelFetch(detailPath,base+ivec2(j,0),0),id,basis);
    vec3 p0=deformed(texelFetch(detailPath,base+ivec2(max(0,j-1),0),0),id,tmp);
    vec3 p1=deformed(texelFetch(detailPath,base+ivec2(min(${N-1},j+1),0),0),id,tmp);
    if(row==split && split<${N}){
      vec3 endpoint=p;
      p=drapeSpan(p0,endpoint,bend);
      p1=mix(p1,endpoint,bend);
    }
    mat3 frame=mat3(modelViewMatrix)*basis;
    vec3 dir=unitOr(mat3(modelViewMatrix)*(p1-p0),frame[2]);
  #endif
  vec4 mv=modelViewMatrix*vec4(p,1.);
  vec3 v=isOrthographic?vec3(0,0,1):normalize(-mv.xyz);
  vec3 l=mat3(viewMatrix)*sun;
  vec3 side=unitOr(cross(dir,v),frame[0]);
  float t=(float(j)-.5*bend)/${N-1}.;
  float px=.5*viewportHeight*projectionMatrix[1][1]/(isOrthographic?1.:max(.001,-mv.z));
  // Only the integer part identifies the lock for motion, dye and light.
  float localWidth=fract(detail.x)*2.56;
  if(localWidth>0.)radiusScale*=localWidth;
  float radius=finish.x*radiusScale*px*hairStrandTaper(t);
  float edge=(gl_VertexID%2==0?-1.:1.)*(radius+.72);
  edgeRadius=vec2(edge,radius);
  mv.xyz+=side*(edge/px);
  gl_Position=projectionMatrix*mv;
  vec4 vis=texelFetch(visibilityMap,ivec2(j,id),0);
  float reach=hairDirectionalVisibility(vis,l,frame[0],frame[1]);
  vec3 normalVS=unitOr(mat3(modelViewMatrix)*vec3(p.x,max(.0,p.y-1.61),p.z-.01),frame[1]);
  vec3 tangent=unitOr(mix(frame[2],dir,.58),dir);
  vec4 silk=texelFetch(sheenMap,ivec2(j,id),0);
  tangent=hairSheenTangent(silk,frame,tangent);
  reach=hairSheenVisibility(silk,reach);
  float seed=mix(fract(float(id)*.61803399),detail.y,.4);
  vec3 c=hairLighting(pigment(t,dyeWeight,id,j,bend,detail.y),tangent,normalVS,v,l,
    finish.y,finish.z,finish.w,t,seed,silk.b,.76,reach);
  float facing=dot(normalVS,v);
  #ifdef SECTIONS
    float fade=influence[code%8];
    float opacity=mix(.28,1.,smoothstep(-.42,.28,facing));
    opacity*=mix(smoothstep(-.08,.2,facing),1.,smoothstep(.15,.42,t));
    opacity=mix(opacity,1.,smoothstep(.53,.84,t));
  #else
    float fade=smoothstep(0.,max(1.,detailCount*.15),detailCount-float(gl_InstanceID));
    float opacity=mix(.18+.82*smoothstep(-.44,.09,facing),1.,smoothstep(.54,.86,t));
  #endif
  float fiberGain=mix(.46,1.77,detail.y);
  strandColor=vec4(showLocks?palette(float(id)):power*c*fiberGain,fade*opacity*hairStrandOpacity(t,seed));
}
`
export const detailFragment=`
varying vec4 strandColor;
varying vec2 edgeRadius;
void main(){
  float r=edgeRadius.y;
  float coverage=clamp(min(2.*r,r+.72-abs(edgeRadius.x))/1.44,0.,1.);
  gl_FragColor=vec4(strandColor.rgb,coverage*strandColor.a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`

export const shadowVertex=`
${deform}
${attributes}
void main(){
  mat3 basis;
  vec3 p=deformed(path,int(lockId),basis);
  gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
  texcoord=uv;ribbon=strip.xy;
}
`
export const shadowFragment=`
#include <common>
#include <packing>
${hairGLSL}
uniform sampler2D coverageMap;
uniform float density;
varying vec2 texcoord;
varying vec2 ribbon;
void main(){
  vec4 data=texture2D(coverageMap,texcoord);
  float edge=min(ribbon.x,1.-ribbon.x);
  // Threshold in shadow texels, independent of the viewing camera.
  // The existing PCF filter integrates a thin lock into a partial shadow.
  float alpha=hairCoverage(data.r,data.g,.5,density)*smoothstep(0.,.22,edge);
  float mask=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
  if(alpha<.23+.66*mask)discard;
  gl_FragColor=packDepthToRGBA(gl_FragCoord.z);
}
`
