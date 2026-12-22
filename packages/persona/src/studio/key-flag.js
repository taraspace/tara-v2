import {Color,DataTexture,LinearFilter,MathUtils,ShaderChunk,Vector2,Vector4} from 'three'

// A finite studio flag projects from one edge of the beam. Dimensions are
// fractions of the beam diameter, so it travels with the spotlight.
export const keyFlagControls=[
  ['keyFlagAngle','Flag rotation',-180,180,0,'°',.5],
  ['keyFlagDepth','Flag depth',0,100,25,'%',.1],
  ['keyFlagLength','Flag length',1,100,100,'%',.1],
  ['keyFlagShift','Flag shift',-50,50,0,'%',.1],
  ['keyFlagFeather','Flag feather',1,50,10,'%',.1]
].map(([id,label,min,max,initial,unit,step])=>({id,label,min,max,default:initial,unit,step}))

const size=256
const ramp=d=>MathUtils.smoothstep(d,-.5,.5)
function createMap(){
  const map=new DataTexture(new Uint8Array(size*size*4),size,size)
  map.minFilter=map.magFilter=LinearFilter
  map.name='Key flag'
  map.userData.keyFlag={axis:new Vector4(),ends:new Vector2(),tint:new Color()}
  return map
}

export function clearKeyFlag(spot){
  if(!spot.map?.userData.keyFlag)return
  spot.map.dispose()
  spot.map=null
}

// Ordinary materials receive the same mask via Three's projected lamp map.
// Only moving the flag itself or changing its filter requires an upload.
export function updateKeyFlag(spot,settings,color){
  if(settings.keyFlag!==true)return clearKeyFlag(spot)
  const map=spot.map??=createMap()
  const flag=map.userData.keyFlag
  const values=keyFlagControls.map(c=>{
    const v=settings[c.id]
    return Number.isFinite(v)?MathUtils.clamp(v,c.min,c.max):c.default
  })
  const signature=values.join(',')+color
  if(signature===flag.signature)return
  flag.signature=signature
  const [angle,depth,length,shift,feather]=values
  const a=MathUtils.degToRad(angle),c=Math.cos(a),s=Math.sin(a)
  const {axis,ends,tint}=flag
  axis.set(c,s,.5-.01*depth,100/feather)
  ends.set(.01*(shift-length*.5),.01*(shift+length*.5))
  tint.set(color)
  const data=map.image.data
  for(let j=0,k=0;j<size;j++)for(let i=0;i<size;i++){
    const x=(i+.5)/size-.5,y=(j+.5)/size-.5
    const u=c*x+s*y,v=c*y-s*x
    const mask=ramp((u-axis.z)*axis.w)*ramp((v-ends.x)*axis.w)*ramp((ends.y-v)*axis.w)
    data[k++]=Math.round(255*(1-mask*(1-tint.r)))
    data[k++]=Math.round(255*(1-mask*(1-tint.g)))
    data[k++]=Math.round(255*(1-mask*(1-tint.b)))
    data[k++]=255
  }
  map.needsUpdate=true
}

// Skin with jewelry can already use all 16 WebGL texture units. Evaluate
// the same three edges directly using the lamp's projected coordinates.
const flagGLSL=/* glsl */`
#if NUM_SPOT_LIGHT_MAPS == 1
#define STUDIO_KEY_FLAG
uniform vec4 flagAxis;
uniform vec2 flagEnds;
uniform vec3 flagTint;
vec3 studioKeyFlag(vec2 uv){
  vec2 d=uv-.5;
  float u=dot(d,flagAxis.xy);
  float v=dot(d,vec2(-flagAxis.y,flagAxis.x));
  vec3 mask=smoothstep(vec3(-.5),vec3(.5),
    vec3(u-flagAxis.z,v-flagEnds.x,flagEnds.y-v)*flagAxis.w);
  return mix(vec3(1.),flagTint,mask.x*mask.y*mask.z);
}
#endif
`

export function keyFlagReceiver(material){
  const uniforms={flagAxis:{value:new Vector4()},flagEnds:{value:new Vector2()},flagTint:{value:new Color()}}
  function update(key){
    const flag=key?.map?.userData.keyFlag
    if(!!flag!==!!material.defines.USE_KEY_FLAG){
      if(flag)material.defines.USE_KEY_FLAG=1
      else delete material.defines.USE_KEY_FLAG
      material.needsUpdate=true
    }
    if(!flag)return
    uniforms.flagAxis.value.copy(flag.axis)
    uniforms.flagEnds.value.copy(flag.ends)
    uniforms.flagTint.value.copy(flag.tint)
  }
  function compile(shader){
    Object.assign(shader.uniforms,uniforms)
    if(!material.defines.USE_KEY_FLAG)return
    // The disk receiver may already have expanded the lighting chunk.
    shader.fragmentShader=flagGLSL+shader.fragmentShader
      .replace('#include <lights_fragment_begin>',ShaderChunk.lights_fragment_begin)
      .replace('spotColor = texture2D( spotLightMap[ SPOT_LIGHT_MAP_INDEX ], spotLightCoord.xy );',`
        #ifdef STUDIO_KEY_FLAG
        spotColor=vec4(studioKeyFlag(spotLightCoord.xy),1.);
        #else
        $&
        #endif`)
  }
  return {update,compile}
}
