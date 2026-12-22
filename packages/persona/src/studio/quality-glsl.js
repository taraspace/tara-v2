// All intermediates contain linear premultiplied color. The browser composites
// the final canvas against the same CSS backdrop as the non-processed studio.
export const vertexShader=`
varying vec2 st;
void main(){
  st=position.xy*.5+.5;
  gl_Position=vec4(position.xy,0.,1.);
}`
export const resolveShader=`
varying vec2 st;
uniform sampler2D incoming,history;
uniform float weight;
void main(){
  vec4 src=texture2D(incoming,st);
  gl_FragColor=weight>=1.?src:mix(texture2D(history,st),src,weight);
}`
export const glareShader=`
varying vec2 st;
uniform sampler2D source;
uniform vec2 stepUV;
uniform float exposure;
uniform bool isolate;
void main(){
  vec3 sum=vec3(0.);
  for(int i=-5;i<=5;i++){
    float k=float(i);
    vec3 rgb=texture2D(source,st+k*stepUV).rgb;
    if(isolate){
      rgb*=exposure;
      float y=dot(rgb,vec3(.2126,.7152,.0722));
      rgb*=smoothstep(.52,1.3,y);
    }
    sum+=rgb*exp(-k*k*.08);
  }
  gl_FragColor=vec4(sum*.163947,1.);
}`
export const compositeShader=`
varying vec2 st;
uniform sampler2D image,viewDepth,glare;
uniform vec4 lens,grade,fx;
uniform vec2 texel;
uniform vec4 projection,gate;
uniform bool perspective,indirectLight,smoothEdges;
uniform float blur,blurLimit,blueFix;
uniform mat4 motion;
float distanceFromEye(float raw){
  float z=raw*2.-1.;
  return perspective?projection.w/min(-1.e-8,z+projection.z):(projection.w-z)/projection.z;
}
vec3 viewAt(vec2 p,float d){
  vec2 ndc=(p*gate.xy+gate.zw)*2.-1.;
  return vec3(ndc*(perspective?d:1.)/(projection.xy*gate.xy),-d);
}
vec2 disk(float i,float n){
  float a=i*2.39996323;
  return vec2(cos(a),sin(a))*sqrt((i+.5)/n);
}
float luma(vec3 v){return dot(v,vec3(.2126,.7152,.0722));}
float radius(float z){
  return min(26.,lens.y*abs(1.-lens.x/max(z,.0001)));
}
vec3 bounced(vec3 p,vec3 normal){
  vec3 sum=vec3(0.);
  vec2 stepUV=projection.xy*.055/max(.02,perspective?-p.z:1.);
  for(int i=0;i<10;i++){
    vec2 uv=st+stepUV*disk(float(i),10.);
    if(any(lessThan(uv,vec2(0.)))||any(greaterThan(uv,vec2(1.))))continue;
    float d=distanceFromEye(texture2D(viewDepth,uv).x);
    vec3 delta=viewAt(uv,d)-p;
    float len=length(delta);
    float k=max(0.,dot(normal,delta)/max(.0001,len)-.045)*(1.-smoothstep(.015,.138,len));
    sum+=texture2D(image,uv).rgb*k;
  }
  return sum*.074;
}
vec4 focusBlur(vec4 color,float z,float r){
  vec4 sum=color;
  float weights=1.;
  for(int i=0;i<18;i++){
    vec2 shift=disk(float(i),18.);
    vec2 uv=st+shift*texel*r;
    float p=distanceFromEye(texture2D(viewDepth,uv).r);
    float nearField=step(p,z);
    float w=nearField*smoothstep(-1.,1.,radius(p)-r*length(shift));
    w+=1.-nearField;
    sum+=texture2D(image,uv)*w;
    weights+=w;
  }
  return sum/weights;
}
vec4 cameraBlur(vec4 incoming,float depth){
  vec4 last=motion*vec4(st*2.-1.,depth*2.-1.,1.);
  if(last.w<=.0001)return incoming;
  vec2 delta=(last.xy/last.w*.5+.5-st)*blur;
  delta*=min(1.,blurLimit/max(1.e-6,length(delta)));
  if(length(delta/texel)<.25)return incoming;
  for(int i=1;i<8;i++)incoming+=texture2D(image,st+delta*(float(i)/8.));
  return incoming*.125;
}
vec4 spatialAA(vec4 c){
  vec4 a=texture2D(image,st+vec2(texel.x,0.)),b=texture2D(image,st-vec2(texel.x,0.));
  vec4 d=texture2D(image,st+vec2(0.,texel.y)),e=texture2D(image,st-vec2(0.,texel.y));
  vec4 avg=(a+b+d+e)*.25;
  float strength=abs(c.a-avg.a)+abs(luma(c.rgb-avg.rgb));
  return mix(c,avg,.37*smoothstep(.045,.21,strength));
}
vec3 gradeColor(vec3 c){
  float y=luma(c);
  c+=grade.z*(c-vec3(y))*smoothstep(.16,.85,y)*.28;
  c.rg+=blueFix*max(0.,c.b-max(c.r,c.g))*vec2(.05,.13);
  c=max(c,vec3(0.));
  // A local filmic shoulder, with a continuous slope at the join.
  vec3 high=max(c-.62,vec3(0.));
  vec3 mapped=min(c,vec3(.62))+high/(vec3(1.)+high/.38);
  return mix(c,mapped,grade.w);
}
void main(){
  vec4 result=texture2D(image,st);
  float raw=texture2D(viewDepth,st).r;
  float z=distanceFromEye(raw);
  vec3 p=viewAt(st,z);
  vec3 n=cross(dFdx(p),dFdy(p));
  n/=max(1.e-14,length(n));
  if(smoothEdges)result=spatialAA(result);
  if(blur>0.)result=cameraBlur(result,raw);
  if(lens.y>0.&&radius(z)>.5)result=focusBlur(result,z,radius(z));
  if(indirectLight&&raw<1.&&result.a>.001)result.rgb+=bounced(p,n)*result.rgb;
  vec3 rgb=result.rgb*grade.x;
  if(fx.x+fx.y>0.){
    vec2 v=st-.5;
    vec3 glow=texture2D(glare,st).rgb*fx.x*.42;
    glow+=fx.y*(.18*texture2D(glare,vec2(.5)-v*.84).rgb+.10*texture2D(glare,vec2(.5)-v*.36).rgb);
    result.a=max(result.a,clamp(dot(glow,vec3(.5)),0.,1.));
    rgb+=glow;
  }
  vec2 xy=2.*(st*gate.xy+gate.zw)-1.;
  rgb*=max(0.,1.-grade.y*smoothstep(.10,2.,dot(xy,xy)));
  vec3 straight=gradeColor(rgb/max(.00001,result.a));
  gl_FragColor=vec4(straight,result.a);
  #include <colorspace_fragment>
  gl_FragColor.rgb*=result.a;
}`
