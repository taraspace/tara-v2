import {Vector4} from 'three'
import {materialSlot,setSlot,slotUniforms} from './material-slots.js'

export function slotSurface(){
  const uniforms={...slotUniforms('Face','Body'),slotGains:{value:new Vector4(1,1,1,1)}}
  function update(look){
    setSlot(uniforms,'Face',look)
    setSlot(uniforms,'Body',look)
    const a=materialSlot(look,'Face'),b=materialSlot(look,'Body')
    uniforms.slotGains.value.set(a?.roughGain??1,a?.specGain??1,b?.roughGain??1,b?.specGain??1)
  }
  return {uniforms,update}
}
// Applied before the opaque outfit and after optional UI inputs, both in the
// viewport and during UV bake. No extra texture samples are required.
export const slotSurfaceGLSL=`
uniform vec4 tintFace,tintBody,finishFace,finishBody,slotGains;
void materialInstance(inout SkinSample s,inout MakeupSample m){
  bool body=vTileUV.x>=.5;
  vec4 tint=body?tintBody:tintFace;
  if(tint.a<=0.)return;
  vec4 param=body?finishBody:finishFace;
  vec2 gain=body?slotGains.zw:slotGains.xy;
  if(tint.x>=0.)s.pigment=mix(s.pigment,tint.xyz*mix(vec3(1.),s.pigment,param.w),tint.a);
  float rough=param.x<0.?s.rough:param.x;
  s.rough=mix(s.rough,clamp(rough*gain.x,.025,1.),tint.a);
  if(param.y>=0.)m.metal=mix(m.metal,param.y,tint.a);
  float spec=param.z<0.?m.specular:param.z*2.;
  m.specular=mix(m.specular,clamp(spec*gain.y,0.,4.),tint.a);
}
`
