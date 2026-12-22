// Keep projected marks in the reference frame of tear-pattern.js. The
// material UV chart can be rotated and may have seams through a mark.
export const tearGLSL=/* glsl */`
#ifdef CLOTH_TEAR
uniform highp sampler2D g_tearTable;
uniform highp sampler2DArray g_tearAtlas;
uniform vec2 g_tearRange;

bool inTearMask(vec2 uv){
  return all(greaterThan(uv,vec2(0.)))&&all(lessThan(uv,vec2(1.)));
}
vec4 tearMask(float layer,vec2 uv,mat2 footprint){
  if(!inTearMask(uv))return vec4(0.);
  return textureGrad(g_tearAtlas,vec3(uv,layer),footprint[0],footprint[1]);
}

// A loose column spreads from the grip, losing a few courses at a time.
// Only the envelope moves during a pull. The stitches stay in place.
float looseColumn(vec2 p,vec2 pixel,float progress){
  float reach=max(-p.y/.76,p.y/.24);
  if(abs(p.x)>.06||reach>=progress)return 0.;
  float strength=smoothstep(0.,.11,progress-reach)*smoothstep(.33,.835,sqrt(progress));
  float drift=.005*sin(23.*p.y)+.002*sin(71.*p.y);
  float x=p.x-drift;
  float line=1.-smoothstep(.002,.019+.5*pixel.x,abs(x));
  line*=min(1.,.021/max(pixel.x,.0001));

  float row=77.*p.y+.13*sin(49.*x);
  vec2 noise=fract((floor(row)+13.5)*vec2(.75487767,.56984029));
  float width=.023+.025*noise.x;
  float broken=1.-smoothstep(.45*width,width,abs(x+.013*(noise.y-.5)));
  float strand=1.-smoothstep(.05,.22,abs(fract(row)-.5));
  float loss=broken*strand*smoothstep(.25,.9,noise.y);
  float resolved=1.-smoothstep(.18,.85,77.*pixel.y);
  return strength*(.114*line+.32*loss*resolved);
}

// Channels are opening, thinning, rim height and edge shadow.
vec4 stockingDamage(vec3 rest){
  mat2x3 pixel=mat2x3(dFdx(rest),dFdy(rest));
  if(vTearSupport.y<=0.)return vec4(0.);
  vec4 damage=vec4(0.);
  float runnerUp=0.;
  for(int i=int(g_tearRange.x);i<int(g_tearRange.y);i++){
    vec4 origin=texelFetch(g_tearTable,ivec2(0,i),0);
    if(origin.x*vTearSupport.z<0.)continue;
    vec4 across=texelFetch(g_tearTable,ivec2(1,i),0);
    vec4 along=texelFetch(g_tearTable,ivec2(2,i),0);
    vec3 local=rest-origin.xyz;
    vec3 axis=normalize(cross(across.xyz,along.xyz));
    float depth=abs(dot(axis,local))/origin.w;
    if(depth>=1.)continue;

    float fade=1.-smoothstep(.7,1.,depth);
    mat3x2 frame=transpose(mat2x3(across.xyz,along.xyz));
    vec2 offset=frame*local;
    mat2 footprint=frame*pixel;
    vec4 mark=texelFetch(g_tearTable,ivec2(3,i),0);
    vec2 uv=offset+vec2(across.w,along.w);
    vec2 trailUV;
    mat2 trailPixel;
    vec4 hole=vec4(0.);
    if(mark.w<1.){
      // A partial run has no cutout. Its width tracks the length of
      // the run, independent of the opening that may eventually form.
      float aspect=length(along.xyz)/length(across.xyz);
      if(mark.w<0.){
        vec2 scale=vec2(aspect,1.);
        vec2 span=abs(footprint[0])+abs(footprint[1]);
        damage.y=max(damage.y,fade*looseColumn(offset*scale,span*scale,-mark.w));
        continue;
      }
      trailUV=vec2(.5,.67)+offset*vec2(aspect/.45,1.);
      trailPixel=mat2(aspect/.45,0.,0.,1.)*footprint;
      fade*=.25+.5*mark.w;
    }else{
      hole=fade*tearMask(mark.x,uv,footprint);
      trailUV=vec2(uv.x,.5+(uv.y-.5)/mark.z);
      // Keep the original stitch footprint even as courses separate.
      trailPixel=footprint;
    }

    vec2 trail=tearMask(mark.y,trailUV,trailPixel).gb;
    float stretch=mark.z*(mark.x>=5.?.78:1.);
    if(trail.x>0.&&stretch>1.&&textureSize(g_tearAtlas,0).z>7){
      // Mirror only the detail coordinate. Derive its footprint from
      // the unfolded row so a turn never collapses the mip level.
      float row=1.-abs(mod(uv.y,2.)-1.);
      mat2 detailPixel=mat2(vec2(trailPixel[0].x,footprint[0].y),
                            vec2(trailPixel[1].x,footprint[1].y));
      float detail=tearMask(7.,vec2(trailUV.x,row),detailPixel).r;
      trail.x*=1.-.8*detail*min(1.,.25+smoothstep(1.,2.,stretch));
    }
    float thin=fade*min(.72,trail.x)*(1.-hole.r);
    float thread=min(1.,1.64*fade*trail.y);
    float edge=mix(hole.a,1.,thread);
    float rim=.25*smoothstep(.45,.85,hole.r)*(1.-smoothstep(.85,.94,hole.r));
    // Fine bridges in the widest opening rise wherever several nearby
    // stitches are missing. Sample an eight-texel neighborhood.
    if(mark.x==6.&&mark.w>=1.&&hole.r<.94&&inTearMask(uv)){
      float gaps=textureLod(g_tearAtlas,vec3(uv,6.),textureSize(g_tearAtlas,0).x==512?2.:3.).r;
      rim=max(rim,.48*fade*smoothstep(.10,.64,gaps));
    }
    runnerUp=max(runnerUp,min(damage.x,hole.r));
    damage=max(damage,vec4(hole.r,thin,rim,edge));
  }
  // Union only the two deepest openings, even when more than two masks
  // overlap. Additional runs cannot enlarge the cut by repeated blending.
  float join=max(0.,.24-damage.x+runnerUp);
  damage.x=min(1.,damage.x+join*join*min(1.,8.*runnerUp)/.96);
  return damage;
}

vec2 tearSlope(vec2 uv,float height){
  mat2 basis=mat2(dFdx(uv),dFdy(uv));
  vec2 delta=vec2(dFdx(height),dFdy(height));
  if(height==0.||abs(determinant(basis))<=1.e-10)return vec2(0.);
  vec2 gradient=.00035*delta*inverse(basis);
  return gradient*inversesqrt(1.+dot(gradient,gradient)/.09);
}
#endif
`

export const applyTearsGLSL=/* glsl */`
#ifdef CLOTH_TEAR
  if(g_tearRange.x<g_tearRange.y){
    float side=vTearSupport.z;
    vec3 rest=.001*vec3(vAnkleRest.x+130.*side,vAnkleRest.y*side,vAnkleRest.z-4.);
    vec4 wearMask=stockingDamage(rest);
    slope-=tearSlope(clothUV,.8*wearMask.z-.12*wearMask.y);
    if(wearMask.x>.94&&g_diagnostic==0)discard;
    float shadow=wearMask.w*(1.-smoothstep(.003,.020,liftM));
    float cover=mix(diffuseColor.a*(1.-wearMask.y),1.,.65*max(shadow,wearMask.z));
    float tone=(1.-.94*wearMask.z)*(1.-shadow);
    diffuseColor.a=cover*(1.-wearMask.x);
    diffuseColor.rgb*=tone;
    clothSheen*=tone;
    clothPearl*=tone;
  }
#endif
`
