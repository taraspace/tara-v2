import {smooth} from '../math/mesh.js'

// Broad relief on either side of the front of the lower leg. The angular
// coordinate follows the neutral cross-section of each shin. Distances are
// measured on the reference body so a subsequent pose cannot move the detail.
export function shinGain(detail){
  const v=detail?.shinDefinition
  return Number.isFinite(v)?Math.max(0,Math.min(100,v))*.01:0
}

function bell(x){
  return Math.exp(-x*x)
}

// Return radial displacement in metres. Positive u points outwards on
// either leg. Leave the calf, knee, ankle and the joint centres alone.
export function shinDisplacement(y,u,v,gain){
  if(!gain||y<=.11||y>=.43||v<=0)return 0
  const a=Math.atan2(u,v)*180/Math.PI
  const band=(angle,radius,center,length)=>bell((a-angle)/radius)*bell((y-center)/length)
  const outer=.93*band(26,18,.23,.082)+.73*band(61,16,.23,.092)-1.67*band(46,13,.235,.055)
  const inner=.51*band(-23,16,.235,.048)-1.17*band(-45,16,.215,.084)
    -1.36*band(-32,25,.164,.045)+.5*band(3,23,.17,.054)
  return .001*gain*(outer+inner)*smooth(.11,.14,y)*smooth(.43,.34,y)*smooth(0,.32,v)
}

// The narrow part of each transition falls between mesh samples. Add
// only this residual as a surface gradient, in millimetres per millimetre,
// in both the live surface and normal-map baker. No change to base color.
export const shinGLSL=`
uniform float shinDefinition;
vec3 shinValley(vec3 q,vec2 side,float y,float depth){
  vec2 tangent=vec2(side.y,-side.x);
  float u=dot(q.xz,tangent)/6.,v=(q.y-y)/48.;
  float h=depth*exp(-u*u-v*v)*smoothstep(6.,27.,dot(q.xz,side));
  return (2.*h)*vec3(tangent.x*u/6.,v/48.,tangent.y*u/6.);
}
float shinMask(vec3 p){
  return smoothstep(.112,.157,p.y)*(1.-smoothstep(.34,.42,p.y))*smoothstep(-.014,.015,p.z);
}
vec3 shinSlope(vec3 p){
  float gain=shinMask(p)*shinDefinition;
  if(gain<=0.)return vec3(0.);
  vec3 q=vec3(1000.*abs(p.x)-130.,1000.*p.y,1000.*p.z+7.);
  // Lean of the neutral shaft relative to the lower ankle.
  q.xz+=vec2(.03,.04)*(q.y-216.);
  vec3 d=shinValley(q,vec2(.71934,.69466),225.,1.76)
        +shinValley(q,vec2(-.62932,.77715),218.,1.23);
  return gain*vec3(sign(p.x)*d.x,d.y+dot(d.xz,vec2(.03,.04)),d.z);
}
`
