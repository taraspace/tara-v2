import * as T from 'three'
import {maskName,maskList,makeupGroups,makeupFor,hasMakeup,shiftFoundation} from './makeup.js'
import {nativeMask,nativeTiles} from '../character/direct.js'
import {authoredMask} from './mask-source.js'

// Share only the immutable pixels. Each portrait creates and disposes its
// own GPU textures so closing a preview cannot invalidate the editor.
const pending=new Map(),loaded=new Map()
const generate=nativeTiles?nativeMask:authoredMask
function prepareMask(id){
  if(loaded.has(id))return
  if(!pending.has(id)){
    const job=generate(id).then(mask=>{loaded.set(id,mask)})
    pending.set(id,job.finally(()=>pending.delete(id)))
  }
  return pending.get(id)
}
export const prepareMakeup=m=>Promise.all(maskList(m).map(prepareMask))
export const masksReady=m=>maskList(m).every(id=>loaded.has(id))

function texture(id){
  const {data,size,channels}=loaded.get(id)
  const t=new T.DataTexture(data,size,size,channels===2?T.RGFormat:T.RedFormat)
  t.name='Makeup · '+id
  t.generateMipmaps=true
  t.minFilter=T.LinearMipmapLinearFilter;t.magFilter=T.LinearFilter
  t.anisotropy=4
  t.needsUpdate=true
  return t
}
export function makeupMaterial(){
  const uniforms={makeupOn:{value:false},paintShape:{value:new T.Vector2()},paintFlags:{value:new T.Vector4()},paintOpacity:{value:new T.Vector4()},
    paintFinish:{value:new T.Vector4()},paintExtra:{value:new T.Vector3()}}
  const active={}
  for(const key of ['Base','Conceal','Cheek','Primary','Secondary','Lip'])uniforms['paint'+key]={value:new T.Color()}
  for(const group of makeupGroups)uniforms['paint'+group+'Mask']={value:null}
  function dispose(){
    for(const group of makeupGroups){
      const slot=uniforms['paint'+group+'Mask']
      slot.value?.dispose();slot.value=null;active[group]=null
    }
  }
  function update(look){
    const m=look.creatorMakeup
    const use=look.shade==='studio'&&hasMakeup(m)
    uniforms.makeupOn.value=use
    if(!use){
      if(!m||!hasMakeup(m))dispose()
      return
    }
    if(!masksReady(m))throw Error('Prepare makeup textures before showing this appearance.')
    const {Foundation:f,Blush:b,Eyes:e,Lips:l}=makeupFor(look)
    for(const [i,g] of makeupGroups.entries()){
      const id=maskName(g,m[g])
      uniforms.paintFlags.value.setComponent(i,id?1:0)
      if(id===active[g])continue
      const slot=uniforms['paint'+g+'Mask']
      slot.value?.dispose()
      slot.value=id?texture(id):null;active[g]=id
    }
    const color=(key,v)=>uniforms['paint'+key].value.fromArray(v)
    color('Base',f.Color)
    color('Conceal',shiftFoundation(f.Color,0,0,.17))
    color('Cheek',b.Color);color('Primary',e.PrimaryColor);color('Secondary',e.SecondaryColor);color('Lip',l.Color)
    uniforms.paintShape.value.set(e.Edge??.5,e.SecondaryStrength??1)
    uniforms.paintOpacity.value.set(f.Intensity,e.Opacity,b.Intensity,l.Opacity)
    uniforms.paintFinish.value.set(f.Roughness,e.Roughness,b.Roughness,l.Roughness)
    uniforms.paintExtra.value.set(f.Concealer,e.Metalness,l.Metalness)
  }
  return {uniforms,dispose,update,get enabled(){return uniforms.makeupOn.value}}
}

// Eyes and foundation have separate primary and secondary coverage.
// Blush and lipstick each use a single red channel.
export const makeupGLSL=`
uniform bool makeupOn;
uniform vec2 paintShape;
uniform sampler2D paintFoundationMask,paintEyesMask,paintBlushMask,paintLipsMask;
uniform vec4 paintFlags,paintOpacity,paintFinish;
uniform vec3 paintExtra,paintBase,paintConceal,paintCheek,paintPrimary,paintSecondary,paintLip;
struct MakeupSample {float metal;float coverage;float specular;float fuzz;};
MakeupSample applyMakeup(inout vec3 base,inout float rough,float cavity){
  MakeupSample s=MakeupSample(0.,0.,.5,1.);
  if(!makeupOn)return s;
  vec2 st=vec2(vNativeUV.x*2.,1.-vNativeUV.y);
  vec4 m=paintFlags*paintOpacity*(1.-step(.5,vNativeUV.x));
  vec2 foundation=texture2D(paintFoundationMask,st).rg*vec2(m.x,paintExtra.x*paintFlags.x*(1.-step(.5,vNativeUV.x)));
  float cheek=texture2D(paintBlushMask,st).r*m.z;
  vec2 eyes=texture2D(paintEyesMask,st).rg;
  eyes=pow(eyes,vec2(exp2((paintShape.x-.5)*2.6)))*m.y;
  eyes.y*=paintShape.y;
  float lip=texture2D(paintLipsMask,st).r*m.w;
  s.coverage=clamp(dot(foundation+eyes,vec2(1.))+cheek+lip,0.,1.);
  if(s.coverage<=0.)return s;
  base=mix(base,paintBase,foundation.x);
  base=mix(base,paintConceal,foundation.y);
  base=mix(base,paintCheek,cheek);
  base=mix(base,paintPrimary,eyes.x);
  base=mix(base,paintSecondary,eyes.y);
  base=mix(base,paintLip,lip);
  float r=mix(rough,paintFinish.x,foundation.x);
  r=mix(r,.6,foundation.y);
  r=mix(r,paintFinish.z,cheek);
  r=mix(r,paintFinish.y,eyes.x);
  r=mix(r,paintFinish.y,eyes.y);
  // The browser has a single cavity channel. Preserve its concavity
  // response while the native multi-channel micro-cavity is unavailable.
  r=mix(r,.8*r,1.-cavity);
  r=mix(r,paintFinish.w,lip);
  rough=mix(rough,clamp(r,.2,.8),s.coverage);
  s.metal=mix(mix(0.,paintExtra.y,eyes.x),paintExtra.y,eyes.y);
  s.metal=mix(s.metal,paintExtra.z,lip);
  s.fuzz=(1.-foundation.x)*(1.-foundation.y)*(1.-cheek)*(1.-eyes.x)*(1.-eyes.y)*(1.-lip);
  s.specular=mix(.5,min(.5,mix(.8*cavity,.8,lip)),s.coverage);
  return s;
}`
