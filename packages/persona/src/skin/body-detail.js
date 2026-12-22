import {hasConversion,localBytes} from '../character/compatibility.js'
import {hasPackageFile} from '../platform/pack-reader.js'
import {readBodyTile} from '../epic/package-reader.js'
import * as T from 'three'
import {reliefTile} from './relief-tile.js'

// Share the private 2K body tile between the character and comparisons.
// Keep the procedural material usable on installations without the skin pack.
const tiles=new Map()
async function load(index){
  const pixels=hasConversion('native-relief-'+index)?await localBytes('native-relief-'+index):await readBodyTile(index)
  if(pixels.length!==2048*2048*4)throw Error('Invalid body detail map')
  const texture=new T.DataTexture(pixels,2048,2048,T.RGBAFormat)
  texture.name='Body normal and cavity · 1002 · '+index
  texture.generateMipmaps=true
  texture.minFilter=T.LinearMipmapLinearFilter
  texture.magFilter=T.LinearFilter
  texture.anisotropy=4
  texture.needsUpdate=true
  return texture
}
export async function acquireBodyDetail(index=2){
  if(!Number.isInteger(index)||index<0||index>8)throw Error('Invalid body texture index')
  if(!hasConversion('native-relief-'+index)&&!hasPackageFile('Skin/surface-'+index+'-2048.bin'))return null
  let entry=tiles.get(index)
  if(!entry){
    entry={owners:0,pending:load(index).catch(error=>{
      tiles.delete(index)
      console.warn(error.message)
      return null
    })}
    tiles.set(index,entry)
  }
  const texture=await entry.pending
  if(!texture)return null
  entry.owners++
  let released=false
  return {texture,index,release(){
    if(released)return
    released=true
    if(--entry.owners===0){tiles.delete(index);texture.dispose()}
  }}
}

// Generated relief follows the neutral body in metres. The existing chart
// sampler is still used for projects with an installed authored surface.
export function proceduralDetail(index=2){
  const texture=new T.DataTexture(reliefTile(index),512,512,T.RGBAFormat)
  texture.name='Humanoit body relief · '+index
  texture.wrapS=texture.wrapT=T.RepeatWrapping
  texture.generateMipmaps=true
  texture.minFilter=T.LinearMipmapLinearFilter
  texture.magFilter=T.LinearFilter
  texture.needsUpdate=true
  return {index,texture,procedural:true,release:()=>texture.dispose()}
}

// Keep the previous tile visible until the new one is ready. A rapid
// selection change or closing the viewport must never publish a stale map.
export function bodyTextureSlot(initial,uniform,notify){
  let current=initial,requested=initial.index,version=0
  return {
    async select(index){
      if(!current||index===requested)return
      requested=index
      const ticket=++version
      if(current.index===index){notify('');return}
      notify('Loading body texture '+index+'…')
      const next=initial.procedural?proceduralDetail(index):await acquireBodyDetail(index)
      if(version!==ticket){next?.release();return}
      if(!next){notify('Body texture '+index+' unavailable. Showing '+current.index+'.');return}
      uniform.value=next.texture
      current.release()
      current=next
      notify('')
    },
    dispose(){version++;current?.release();current=null}
  }
}

export const bodyDetailGLSL=`
uniform sampler2D bodyDetailMap;
uniform float bodyDefinition;
uniform bool generatedRelief;
// Combine the three rest-space height gradients before posing. The same
// gradient drives the viewport normal and UV bake, including across seams.
void nativeBodyRelief(vec3 p,float suit,float stocking,inout vec3 slope,inout float cavity){
  vec3 q=p/.055,dx=dFdx(q),dy=dFdy(q);
  vec3 w=abs(cross(dx,dy));
  w/=max(1.e-12,max(w.x,max(w.y,w.z)));
  w*=w;w*=w;w/=max(1.e-6,w.x+w.y+w.z);
  float gain=bodyDefinition*(1.-suit)*(1.-stocking)*(1.-smoothstep(1.31,1.346,p.y));
  float fade=1.-smoothstep(.008,.054,max(length(dx),length(dy)));
  if(gain<=0.||fade<=0.)return;
  vec3 x=textureGrad(bodyDetailMap,q.zy+.23,dx.zy,dy.zy).rgb;
  vec3 y=textureGrad(bodyDetailMap,q.xz+.46,dx.xz,dy.xz).rgb;
  vec3 z=textureGrad(bodyDetailMap,q.xy,dx.xy,dy.xy).rgb;
  vec2 zero=vec2(128./255.);
  vec3 gradient=vec3(0.,x.g-zero.y,x.r-zero.x)*w.x
               +vec3(y.r-zero.x,0.,y.g-zero.y)*w.y
               +vec3(z.rg-zero,0.)*w.z;
  slope+=gradient*(.68*fade*gain);
  cavity*=1.-min(.45,.36*gain*fade*dot(w,vec3(x.b,y.b,z.b)))*(1.-customBody.w);
}
#ifdef STUDIO_PREVIEW
// The second tile uses the active body layout, independently of the face.
// Filter out the fine grain under the opaque fitting layer. Its broad
// contours can still catch light without changing the fabric or opacity.
void bodyRelief(vec3 p,float suit,float stocking,inout CustomChannels mapped,inout float cavity){
  vec2 uv=vec2(2.*vTileUV.x-1.,1.-vTileUV.y);
  vec2 dx=dFdx(uv),dy=dFdy(uv);
  float amount=bodyDefinition*(1.-stocking)*(1.-smoothstep(1.31,1.346,p.y));
  float panel=smoothstep(.925,.985,p.y)*(1.-smoothstep(1.16,1.21,p.y));
  amount*=mix(1.,panel,suit);
  if(amount<=0.||uv.x<0.)return;
  float lod=.5*log2(max(1.,max(dot(dx,dx),dot(dy,dy))*2048.*2048.));
  vec4 broad=textureLod(bodyDetailMap,uv,max(2.3,lod));
  vec4 detail=textureGrad(bodyDetailMap,uv,dx,dy);
  vec2 slope=(broad.xy*2.-1.)/max(.4,broad.z*2.-1.);
  vec2 fine=(detail.xy*2.-1.)/max(.4,detail.z*2.-1.)-slope;
  // Increase the larger forms without magnifying pores at high strength.
  mapped.bodySlope.xy=amount*slope;
  mapped.bodySlope.zw=min(amount,1.)*(1.-suit)*fine;
  cavity*=1.-min(.72,amount*mix(detail.a,broad.a,suit))*(1.-customBody.w);
}
#endif
`
