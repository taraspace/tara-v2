import {smooth} from '../math/mesh.js'
import {animeFields} from './preview-fields.js'

// The schema is shared by the settings dialog, saved projects and the
// standalone animated head. Use radians for angles and [0,1] for gains.
const controls=animeFields.map(f=>({
  ...f,name:'anime'+f.id[0].toUpperCase()+f.id.slice(1),scale:f.unit==='°'?Math.PI/180:.01
}))

export function animeUniforms(){
  return Object.fromEntries(controls.map(f=>[f.name,{value:f.default*f.scale}]))
}

export function updateAnimeUniforms(uniforms,look){
  const settings=look.animeShading??look.pipelineSettings?.anime
  for(const f of controls){
    const v=settings?.[f.id]
    const x=Number.isFinite(v)?Math.max(f.min,Math.min(f.max,v)):f.default
    uniforms[f.name].value=x*f.scale
  }
}

// Keep narrow creases on the actual surface, but light the fabric and
// shoulder cap as broad, connected shapes. Limit diffusion to a set of
// material vertices fixed in the bind pose. No geometry or export normals
// are edited. The additive guide is zero elsewhere and follows posing.
export function animeNormalPass(body){
  const {anchor,topology:{neighbors,offsets}}=body
  const ids=[],weights=[]
  for(let k=0;k<anchor.length;k+=3){
    const x=Math.abs(anchor[k]),y=anchor[k+1]
    if(x>=.435||y<=.12||y>=1.45||offsets[k/3]===offsets[k/3+1])continue
    const torso=smooth(.66,.94,y)*smooth(1.45,1.39,y)*smooth(.278,.148,x)
    const leg=.68*smooth(.12,.22,y)*smooth(.95,.70,y)*smooth(.29,.21,x)
    const elbow=.55*smooth(.435,.33,x)*smooth(1.385,1.30,y)*smooth(.90,1.02,y)
    const mask=Math.max(torso,leg,elbow)
    if(!mask)continue
    ids.push(k/3)
    weights.push(mask)
  }
  const a=new Float32Array(anchor.length),b=new Float32Array(anchor.length)
  return (source,delta)=>{
    a.set(source);b.set(source)
    let input=a,out=b
    for(let pass=0;pass<9;pass++){
      for(let i=0;i<ids.length;i++){
        const v=ids[i],start=offsets[v],end=offsets[v+1],k=3*v
        let x=0,y=0,z=0
        for(let q=start;q<end;q++){
          const j=neighbors[q]*3
          x+=input[j];y+=input[j+1];z+=input[j+2]
        }
        const avg=.76/(end-start)
        out[k]=.24*input[k]+avg*x
        out[k+1]=.24*input[k+1]+avg*y
        out[k+2]=.24*input[k+2]+avg*z
      }
      const tmp=input;input=out;out=tmp
    }
    for(let i=0;i<ids.length;i++){
      const k=3*ids[i],x=input[k],y=input[k+1],z=input[k+2]
      const len=Math.sqrt(x*x+y*y+z*z)
      const w=weights[i]*smooth(.16,.45,len)
      const gain=w/Math.max(len,.001)
      delta[k]=x*gain-source[k]*w
      delta[k+1]=y*gain-source[k+1]*w
      delta[k+2]=z*gain-source[k+2]*w
    }
  }
}

// Curvature of the *posed* surface, independent of camera and lighting.
// Sample a short geodesic ring, so a nearby arm never darkens the spine.
// Positive normal convergence means a hollow. A flat or convex panel
// contributes no occlusion. Store it beside the guide in one attribute.
export function animeReliefPass({anchor,topology:{offsets,neighbors}}){
  const ids=[],indices=[],starts=[0],weights=[]
  const seen=new Int32Array(anchor.length/3).fill(-1),queue=[]
  for(let v=0;v<seen.length;v++){
    const k=v*3,x=Math.abs(anchor[k]),y=anchor[k+1],z=anchor[k+2]
    const w=smooth(.18,.11,x)*smooth(.925,1.055,y)*smooth(1.46,1.39,y)*smooth(-.018,-.065,z)
    if(!w)continue
    seen[v]=v
    queue.length=0
    queue.push(v)
    let start=0
    for(let ring=0;ring<3;ring++){
      const end=queue.length
      for(let i=start;i<end;i++){
        const a=queue[i]
        for(let j=offsets[a];j<offsets[a+1];j++){
          const b=neighbors[j]
          if(seen[b]===v)continue
          seen[b]=v
          queue.push(b)
          if(ring>0)indices.push(b*3)
        }
      }
      start=end
    }
    ids.push(v)
    weights.push(w)
    starts.push(indices.length)
  }
  const score=new Float32Array(seen.length)
  return (position,normal,out)=>{
    for(let i=0;i<ids.length;i++){
      const v=ids[i],k=3*v
      let sum=0
      for(let r=starts[i];r<starts[i+1];r++){
        const j=indices[r]
        const x=position[j]-position[k],y=position[j+1]-position[k+1],z=position[j+2]-position[k+2]
        const d2=x*x+y*y+z*z
        if(d2<1e-10)continue
        const bend=(normal[k]-normal[j])*x+(normal[k+1]-normal[j+1])*y+(normal[k+2]-normal[j+2])*z
        sum+=Math.min(.48,Math.max(0,bend/Math.sqrt(d2)-.022))
      }
      score[v]=weights[i]*Math.min(.55,3.9*sum/Math.max(1,starts[i+1]-starts[i]))
    }
    for(const v of ids){
      let value=score[v]*2
      for(let j=offsets[v];j<offsets[v+1];j++)value+=score[neighbors[j]]
      out[4*v+3]=value/(2+offsets[v+1]-offsets[v])
    }
  }
}

// Each independently posed surface needs its own guide, including
// the alternate Side reference. Keep the buffers in welded vertex order.
export function animeGuidePass(body){
  const guide=animeNormalPass(body)
  const relief=body.engine==='epic'?animeReliefPass(body):null
  const delta=new Float32Array(body.anchor.length)
  return (position,normal,out)=>{
    guide(normal,delta)
    for(let i=0,j=0;i<delta.length;i+=3,j+=4){
      out[j]=delta[i]
      out[j+1]=delta[i+1]
      out[j+2]=delta[i+2]
      out[j+3]=0
    }
    if(relief&&position)relief(position,normal,out)
  }
}

// Both shaders share the same directional key. An orbit changes the
// projection and highlights but never rotates this light around the model.
export const animeKeyGLSL=`
uniform float animeAzimuth,animeElevation;
vec3 animeKey(){
  float h=cos(animeElevation);
  return vec3(h*sin(animeAzimuth),sin(animeElevation),h*cos(animeAzimuth));
}
`

const backGLSL=`
// Narrow the broad curvature signal along the spine and the inner
// margins of the shoulder blades. The guide follows material coordinates
// as the pose changes. Flat areas without a measured hollow stay unmarked.
vec2 animeBackRelief(vec3 form,float cavity,float dorsum){
  float x=abs(form.x);
  float lower=smoothstep(1.,1.083,form.y)*(1.-smoothstep(1.19,1.27,form.y));
  float line=x/.010;
  float middle=.32+exp(-line*line);
  middle*=.48+.56*(1.-smoothstep(1.042,1.215,form.y))+.23*(1.-smoothstep(1.08,1.124,form.y));
  float midline=mix(cavity,cavity*middle,lower*(1.-smoothstep(.035,.072,x)));
  // A slender medial border turns out and softens at the lower
  // tip. End the arc before the ribs turn into the waist.
  float t=(1.29-form.y)/.05;
  float border=.044+.019*t+.011*t*t;
  float width=mix(.005,.018,1.-smoothstep(1.22,1.317,form.y));
  float edge=(x-border)/width;
  float taper=smoothstep(1.202,1.236,form.y)*(1.-smoothstep(1.261,1.354,form.y));
  float blade=exp(-edge*edge)*taper*smoothstep(.001,.019,cavity);
  // Separate light placement from persistent contact shadow. The
  // signed bias rounds the flank, while the inner margin turns with it.
  float hollow=min(.69,midline+.52*blade)*animeRelief*2.;
  float flank=smoothstep(.056,.155,x);
  // The shoulder turns up toward the light above the rib cage.
  // Keep the shadow under the blade separate from the side plane.
  float bias=.042+mix(-.197,.16,smoothstep(1.194,1.253,form.y))*flank;
  return vec2(bias*dorsum-.53*hollow,hollow);
}
`

export const animeOutlineGLSL=`
// A constant Fresnel threshold produces oversized strokes on flat folds
// and a broken line on fingers. Estimate the radius normal to the edge,
// then convert a screen-space stroke into a local facing threshold.
// Position is the vector from the surface to the camera, in view metres.
float animeOutline(vec3 n,vec3 eye,vec3 position){
  float facing=dot(n,eye);
  vec3 dx=dFdx(position),dy=dFdy(position);
  vec2 across=n.xy/max(.001,length(n.xy));
  vec2 gradient=vec2(dFdx(facing),dFdy(facing));
  float curvature=-dot(across,gradient)/max(1.e-6,length(across.x*dx+across.y*dy));
  float pixel=sqrt(abs(dot(cross(dx,dy),eye)));
  float stroke=clamp(.002,1.13*pixel,1.76*pixel)*2.*animeInk;
  float angle=sqrt(2.*stroke*max(0.,curvature));
  float width=clamp(angle,.06,.64);
  float aa=clamp(.63*length(gradient),.035,.25);
  float coverage=1.-smoothstep(width-aa,width+aa,abs(facing));
  float convex=-dot(across,gradient)/max(length(gradient),.0001);
  return coverage*smoothstep(.06,.58,convex)*smoothstep(0.,.12,angle)*smoothstep(0.,.25,animeInk);
}
`

// Every surface gets the same directional light and shadow strength.
// Each material family decides where the bands fall and what colour to
// use for the shadow. Neither the camera nor the pose steers the key.
export const animePaletteGLSL=`
${animeKeyGLSL}
uniform float animeShadow,animeSoftness,animeWarmth,animeInk,animeHighlight;
uniform float animeBands,animeDetailInk;
vec3 animeDirect(){return mat3(viewMatrix)*animeKey();}
vec3 animeCounter(){return mat3(viewMatrix)*(animeKey()*vec3(-1.,1.,-1.));}
// A neutral midpoint preserves blonde, auburn and dyed roots. Both
// swept combs and bundled grooms follow the same warmth adjustment.
vec3 animeHairTint(){
  return mix(vec3(.27,.305,.46),vec3(.47,.315,.255),animeWarmth);
}
vec3 animePalette(vec3 day,vec3 tint,float shade){
  // At maximum strength use two shadow layers. Linear extrapolation
  // past the default would clip individual colour channels to black.
  vec3 layer=mix(vec3(1.),tint,shade);
  vec3 color=day*mix(vec3(1.),layer,min(1.,2.*animeShadow));
  return color*mix(vec3(1.),layer,max(0.,2.*animeShadow-1.));
}
`

export const animeSurfaceGLSL=`
${animePaletteGLSL}
${animeOutlineGLSL}
`

export const animeLightingGLSL=`
${animeSurfaceGLSL}
uniform float animeRelief,animeFaceLight;
vec3 animeLight(vec3 guide,vec3 eye,vec3 base,float cloth,float occlusion,float fill,float dorsum,vec2 form){
  vec3 light=animeDirect();
  float mainLight=dot(guide,light);
  float backLight=.83*dot(guide,animeCounter());
  // A hard switch between the two lights leaves a dark stripe down a
  // cylindrical limb. Round their meeting point on skin, retaining the
  // tighter falloff that defines the folds of the matte fabric.
  float delta=backLight-mainLight;
  float wrap=.5*(mainLight+backLight+sqrt(delta*delta+.115));
  float panel=mix(mainLight,backLight,smoothstep(-.12,.12,delta));
  float key=mix(wrap,panel,cloth)+form.x;
  float blur=.004+animeSoftness*animeSoftness*.22;
  float spread=max(blur,min(.3,.63*fwidth(key)));
  spread=max(spread,mix(.008+.304*animeSoftness,.02+.23*animeSoftness,cloth));
  // Broad, curved panels need a continuous halftone between their bands.
  // This avoids a solid plate of shadow across the back on a camera turn.
  spread=mix(spread,max(spread,.13+.16*animeSoftness),dorsum);
  float boundary=.28-key;
  float shadow=smoothstep(-spread,spread,boundary);
  float deep=smoothstep(.28-spread,.28+spread,boundary);
  float contact=1.-smoothstep(.22,.94,occlusion);
  float band=.68*shadow+.32*deep;
  float shade=mix(1.-smoothstep(-.12,.83,key),band,.36+.64*animeBands);
  shade=min(1.,shade+.42*contact);
  // Reflected fill softens broad downward-facing folds on matte fabric.
  float matte=.32*(1.-smoothstep(-.52,.68,key))+.06*contact;
  shade=mix(shade,matte,fill);
  float broadTone=.79*(1.-smoothstep(-.35,.91,key));
  shade=mix(shade,broadTone,dorsum*.64);
  shade=min(1.,shade+.19*form.y);

  // Different light and shadow palettes for warm skin and opaque fabric.
  // Keep the hue of the shadow edge independent of its softness.
  vec3 lit=base*mix(vec3(1.162,1.493,1.544),vec3(1.009,1.075,1.166),cloth);
  vec3 tint=mix(vec3(.62,.62,.65),vec3(.764,.352,.306),animeWarmth);
  vec3 fabricTint=mix(vec3(.56,.536,.683),vec3(.625,.555,.635),dorsum);
  vec3 color=animePalette(lit,mix(tint,fabricTint,cloth),shade);
  float edge=1.-smoothstep(.02,.05+spread,abs(boundary));
  color*=1.-vec3(.0,.05,.06)*animeWarmth*edge*animeShadow*2.*(1.-cloth);

  // A restrained view-dependent highlight on the side facing the key.
  vec3 halfAngle=eye+light;
  float h=dot(guide,halfAngle)/max(.0001,length(halfAngle));
  float aa=max(.004+.035*animeSoftness,min(.08,.63*fwidth(h)));
  float highlight=smoothstep(.966-aa,.966+aa,h)*(1.-shadow)*(1.-contact)*
    smoothstep(.04,.52,mainLight)*(1.-smoothstep(0.,.22,form.y));
  color=mix(color,vec3(1.,.975,.94),highlight*animeHighlight*mix(.32,.17,cloth)*(1.-.48*dorsum));
  return max(color,vec3(0.));
}
${backGLSL}
uniform bool animeHead;
uniform mat4 animeViewToHead;
uniform float animeJawOpen;
// At the neck seam both meshes use the same normal and the same soft
// palette. Hard bands on the tendons would form a fork below the chin.
vec3 animeThroat(vec3 base,float light,float contact){
  vec3 shade=mix(vec3(.95,1.045,1.06),vec3(1.01,.725,.664),animeWarmth);
  float dark=.38*(1.-smoothstep(-.67,.64,light));
  return base*mix(vec3(1.175,1.546,1.586),shade,min(1.4,2.*animeShadow*(dark+contact)));
}

// The jaw casts onto both the neck bridge and the upper body. Evaluate
// the same soft, oval occluder in head heights on each side of the seam.
// The distance from the ray toward the key determines the penumbra.
vec3 animeChinShade(vec3 color,vec3 base,vec3 p,vec3 key,float opening){
  vec3 delta=vec3(0.,.068-.06*opening,.228)-p;
  float t=max(0.,dot(delta,key));
  float radius=length((delta-key*t)*vec3(.76,1.,1.));
  float band=.168*(.72+.56*animeSoftness);
  float hit=1.-smoothstep(.19-band,.19+band,radius);
  // Taper toward the clavicles. A bent head must never project a
  // second shadow onto the nape or across the shoulders.
  float arch=p.y-1.5*p.x*p.x;
  float throat=smoothstep(-.14,.03,p.z-.55*max(0.,-.038-p.y))*smoothstep(-.295,-.129,arch);
  float power=smoothstep(.03,.68,key.y)*smoothstep(0.,.13,t);
  vec3 tone=mix(vec3(.81,.89,.92),vec3(.86,.573,.488),animeWarmth);
  float alpha=min(1.,1.96*animeShadow*throat*hit*power);
  return mix(color,min(base*tone*.94,color),alpha);
}

vec3 animeShade(vec3 n,vec3 eye,vec3 base,float cloth,float occlusion,vec3 position,vec3 guide,float fill,float dorsum,vec2 form,float collar){
  vec3 color=animeLight(guide,eye,base,cloth,occlusion,fill,dorsum,form);
  color=mix(color,animeThroat(base,dot(n,mat3(viewMatrix)*animeKey()),.115),collar);
  if(animeHead&&collar>0.){
    vec3 p=(animeViewToHead*vec4(-position,1.)).xyz;
    vec3 key=normalize(mat3(animeViewToHead)*mat3(viewMatrix)*animeKey());
    color=mix(color,animeChinShade(color,base,p,key,animeJawOpen),collar);
  }
  vec3 ink=mix(vec3(.13,.047,.039),vec3(.082,.055,.093),cloth);
  // A narrow fold can graze the camera for less than one pixel. Fade
  // interior strokes where the broader surface still faces the viewer.
  float broad=abs(dot(guide,eye));
  float interior=smoothstep(0.,.086,dot(guide-n,eye))*smoothstep(.03,.13,broad);
  return mix(color,ink,animeOutline(n,eye,position)*(1.-interior));
}
`
