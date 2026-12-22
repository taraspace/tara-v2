import {tearNormals} from './sclera.js'
import * as T from 'three'
import {materialSlot} from '../studio/material-slots.js'
import {eyeGraph,graph,parameters,ramps} from './eye-graph.js'

let data,pending,tearNormal,loading
export async function prepareEyeSurfaces(look){
  const slots=look.creatorMaterials?.items
  const shell=eyeGraph('EyeShell',slots?.EyeShell?.source),tear=eyeGraph('LacrimalFluid',slots?.LacrimalFluid?.source)
  if(!shell&&!tear)return
  const jobs=[]
  if(!data){
    pending??=import('../dna/face.js').then(m=>m.eyeAccessoryFit()).then(result=>{data=result}).finally(()=>{pending=null})
    jobs.push(pending)
  }
  if(tear&&!tearNormal){
    loading??=tearNormals().then(result=>{tearNormal=result}).finally(()=>{loading=null})
    jobs.push(loading)
  }
  await Promise.all(jobs)
}
// The shell reads the opaque scene through Three's transmission pass.
// Skin, lashes, and glass retain their own depth tests. No global post
// process or extra sampler is added to either of the skin shaders.
const shellVS=`
varying vec2 surfaceUV;
varying vec4 surfaceClip;
varying float blurUnit;
void main(){
  vec4 local=modelViewMatrix*vec4(position,1.);
  gl_Position=projectionMatrix*local;
  surfaceClip=gl_Position;
  surfaceUV=uv;
  float scale=isOrthographic?1.:max(.0001,-local.z);
  blurUnit=abs(projectionMatrix[1][1])*.01/scale;
}`
const shellFS=`
uniform sampler2D transmissionSamplerMap;
varying vec2 surfaceUV;
varying vec4 surfaceClip;
varying float blurUnit;
uniform vec4 shellRadius[4],shellHardness[4];
uniform vec3 shadowTint,blurColor;
uniform float shellBlur,shellShadow,shellStrength;
uniform vec2 shellOffsets[16];
// UMaterialExpressionSphereMask, four scalar distances per group.
float inverseMasks(vec4 distanceToEdges,vec4 radius,vec4 hardness){
  vec4 normalized=distanceToEdges*(1./max(vec4(.00001),radius));
  vec4 inner=vec4(1.)-clamp((1.-normalized)*(1./max(vec4(.00001),1.-hardness)),0.,1.);
  return (inner.x*inner.z)*(inner.y*inner.w);
}
void main(){
  vec2 uv=surfaceClip.xy/surfaceClip.w*.5+.5;
  vec4 edges=abs(vec4(surfaceUV,1.-surfaceUV));
  float blurInner=inverseMasks(edges,shellRadius[0],shellHardness[0]);
  float blurBorder=inverseMasks(edges,shellRadius[1],shellHardness[1]);
  float shadowInner=inverseMasks(edges,shellRadius[2],shellHardness[2]);
  float shadowBorder=inverseMasks(edges,shellRadius[3],shellHardness[3]);
  float blur=1.-clamp(1.-blurBorder+blurInner,0.,1.);
  float shadow=clamp((1.-shadowInner)*shadowBorder,0.,1.);
  shadow*=shadow;
  // The blur diverges at the lid contour. Implicit mip selection there
  // crosses uncovered fragments, leaving a dotted line at grazing angles.
  vec3 center=textureLod(transmissionSamplerMap,uv,0.).rgb;
  vec3 result=center;
  if(blur>0.){
    vec3 sum=vec3(0.);
    for(int i=0;i<16;i++)sum+=textureLod(transmissionSamplerMap,uv+shellOffsets[i]*(shellBlur*blurUnit),0.).rgb;
    result=mix(center,blurColor*sum*(1./16.),blur);
  }
  result*=mix(vec3(1.),shadowTint,shadow)*(1.-shellShadow*shadow);
  gl_FragColor=vec4(mix(center,result,shellStrength),1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`
function shellLayer(){
  const mat=new T.MeshPhysicalMaterial({name:'Eye occlusion',transmission:1,depthWrite:false})
  const u={shellRadius:{value:new Float32Array(16)},shellHardness:{value:new Float32Array(16)},
    shadowTint:{value:new T.Color()},blurColor:{value:new T.Color()},
    shellOffsets:{value:Float32Array.from(graph.offsets.flat())},shellBlur:{value:0},shellShadow:{value:0},shellStrength:{value:1}}
  mat.onBeforeCompile=shader=>{
    Object.assign(shader.uniforms,u)
    shader.vertexShader=shellVS
    shader.fragmentShader=shellFS
  }
  mat.customProgramCacheKey=()=>'ultrahuman-eye-shell-1'
  function update(item){
    const p=parameters('EyeShell',item.source,item.graph),{radius,hardness}=ramps(p)
    u.shellRadius.value.set(radius);u.shellHardness.value.set(hardness)
    u.blurColor.value.fromArray(p['Blur color'])
    u.shadowTint.value.fromArray(p.ShadowTint)
    if(item.color)u.shadowTint.value.set(item.color)
    u.shellBlur.value=graph.blurScale*p['Blur Size']
    u.shellShadow.value=p.ShadowMultiply
    u.shellStrength.value=item.strength
  }
  return {mat,update}
}

function tearLayer(){
  const {data,width,height}=tearNormal
  const map=new T.DataTexture(data,width,height)
  map.generateMipmaps=true;map.magFilter=T.LinearFilter;map.minFilter=T.LinearMipmapLinearFilter
  map.flipY=false;map.wrapS=map.wrapT=T.RepeatWrapping
  map.repeat.setScalar(graph.normalScale)
  map.anisotropy=4;map.needsUpdate=true
  const mat=new T.MeshPhysicalMaterial({name:'Lacrimal fluid',transparent:true,depthWrite:false,
    normalMap:map,metalness:graph.tear.Metallic,roughness:.06,side:T.DoubleSide})
  mat.forceSinglePass=true
  mat.normalScale.set(graph.normalStrength,-graph.normalStrength)
  const u={tearOffset:{value:0},tearFades:{value:new T.Vector2()}}
  mat.onBeforeCompile=shader=>{
    Object.assign(shader.uniforms,u)
    shader.vertexShader='varying float eyeRimU;uniform float tearOffset;\n'+shader.vertexShader.replace('#include <project_vertex>',`
      eyeRimU=uv.x;
      #include <project_vertex>
      mvPosition.xyz-=normalize(mvPosition.xyz)*min(tearOffset,max(0.,-mvPosition.z-.001));
      gl_Position=projectionMatrix*mvPosition;
    `)
    shader.fragmentShader='varying float eyeRimU;uniform vec2 tearFades;\n'+shader.fragmentShader.replace('#include <opaque_fragment>',`
      float f=fract((1.-(eyeRimU+${graph.shift}))*${graph.frequency});
      diffuseColor.a*=smoothstep(tearFades.x,max(tearFades.y,tearFades.x+.00001),f);
      #include <opaque_fragment>`)
  }
  mat.customProgramCacheKey=()=>'ultrahuman-tear-film-1'
  function update(item){
    const p=parameters('LacrimalFluid',item.source,item.graph)
    u.tearOffset.value=T.MathUtils.clamp(p.DepthOffset*.01,-.01,.01)
    u.tearFades.value.set(p.FadeStart,p.FadeEnd)
    mat.opacity=T.MathUtils.clamp(p.Opacity*item.strength,0,1)
    mat.color.set(item.color||'#ffffff')
  }
  return {mat,update}
}

function layer(group,name,geometry,style){
  const {uv,triangles,ids}=geometry
  const g=new T.BufferGeometry()
  g.setAttribute('position',new T.BufferAttribute(new Float32Array(3*ids.length),3).setUsage(T.DynamicDrawUsage))
  g.setAttribute('uv',new T.BufferAttribute(uv,2))
  g.setIndex(new T.BufferAttribute(triangles,1))
  const obj=new T.Mesh(g,style.mat)
  obj.name=name;obj.visible=false;obj.userData.eyePreview=true
  group.add(obj)
  const v=new T.Vector3()
  return {
    show(item){
      obj.visible=!!item&&item.strength>0
      if(obj.visible)style.update(item)
    },
    set(points,matrix){
      const a=g.attributes.position
      for(let i=0;i<ids.length;i++)v.fromArray(points,3*ids[i]).applyMatrix4(matrix).toArray(a.array,i*3)
      a.needsUpdate=true
      g.computeBoundingSphere()
      if(style.mat.normalMap)g.computeVertexNormals()
    },
    dispose(){obj.removeFromParent();g.dispose();style.mat.normalMap?.dispose();style.mat.dispose()}
  }
}
function source(look,key){
  const m=materialSlot(look,key)
  if(eyeGraph(key,m?.source))return m
}
export function eyeOverlays(group){
  const v=new T.Vector3(),forward=new T.Matrix4(),inverse=new T.Matrix4()
  let shell,tear,previous,previousLeft,previousRight,points
  function transform(input){
    const result=new Float32Array(input.length)
    for(let i=0;i<input.length;i+=3)v.fromArray(input,i).applyMatrix4(inverse).toArray(result,i)
    return result
  }
  function update(head,look){
    if(!data)return
    const show=head&&look.mode==='studio'
    const occlusion=show&&source(look,'EyeShell'),fluid=show&&source(look,'LacrimalFluid')
    if(occlusion&&!shell)shell=layer(group,'Eye shell',data.shell,shellLayer())
    if(fluid&&!tear&&tearNormal)tear=layer(group,'Tear film',data.tear,tearLayer())
    shell?.show(occlusion);tear?.show(fluid)
    if(!occlusion&&!fluid)return
    const {anchor,eyeLeft,eyeRight,layout}=head
    if(previous!==anchor||previousLeft!==eyeLeft||previousRight!==eyeRight){
      forward.set(...layout.dnaToAnchor,0,0,0,1).premultiply(new T.Matrix4().makeScale(.01,.01,.01))
      inverse.copy(forward).invert()
      points=data.fit(transform(anchor),transform(eyeLeft),transform(eyeRight))
      previous=anchor;previousLeft=eyeLeft;previousRight=eyeRight
    }
    if(occlusion)shell?.set(points.shell,forward)
    if(fluid)tear?.set(points.tear,forward)
  }
  return {update,dispose(){shell?.dispose();tear?.dispose()}}
}
