// Broken grain in rest-space metres. Couple the slopes, dye and roughness
// to the same height field so pores stay registered when the panel bends.
export function finish(material,region){
  if(region==='hardware')return
  const setup=material.onBeforeCompile,key=material.customProgramCacheKey()
  material.customProgramCacheKey=()=>key+'-moto'
  material.onBeforeCompile=(shader,renderer)=>{
    setup.call(material,shader,renderer)
    shader.uniforms.motoThread={value:region==='thread'}
    const direct='RE_Direct_Physical(light,p,n,view,ccNormal,mat,reflected);'
    shader.fragmentShader='uniform bool motoThread;\n'+shader.fragmentShader.replace(direct,direct+`
      // Wider, lower intensity reflection from the waxed layer under
      // the clear grain. Follow the key and let the folds shadow it.
      if(g_kind==FAB_LEATHER&&!motoThread){
        vec3 delta=reflect(-view,n)-light.direction;
        float gloss=1.-smoothstep(.26,.78,mat.roughness);
        float spread=exp(-2.85*dot(delta,delta));
        reflected.directSpecular+=light.color*(.055*gloss*spread*
          (1.-.93*vOcclusion)*saturate(dot(n,light.direction)));
      }
    `).replace('void main() {',`/* height gradient and value */
      vec3 hideGrain(vec2 p){
        vec2 q=floor(p),f=fract(p),s=f*f*(3.-2.*f);
        float a=clothRandom(q),b=clothRandom(q+vec2(1,0));
        float c=clothRandom(q+vec2(0,1)),d=clothRandom(q+1.);
        vec2 gradient=6.*f*(1.-f)*vec2(mix(b-a,d-c,s.y),mix(c-a,d-b,s.x));
        return vec3(gradient,mix(mix(a,b,s.x),mix(c,d,s.x),s.y)-.5);
      }
      void main() {`).replace('normal=clothUnit(yarnBasis',`
      if(g_kind==FAB_LEATHER&&!motoThread){
        vec2 p=clothUV*vec2(288.,361.);
        vec3 macro=hideGrain(p*.19);
        vec3 skin=hideGrain(p+macro.xy*.37)*clothResolved(p);
        vec3 pore=hideGrain(p*3.4+skin.xy*.19)*clothResolved(p*3.4);
        if(!g_normalMapSet&&!g_weaveNormalMapSet)
          slope-=g_weaveNormalStrength*(.34*skin.xy+.23*pore.xy+.11*macro.xy);
        if(!g_roughnessMapSet)
          roughnessFactor+=.093*vOcclusion-.092*skin.z-.058*pore.z-.092*macro.z;
        if(!g_colorMapSet)diffuseColor.rgb*=1.+.17*macro.z+.32*skin.z+.22*pore.z;
      }
      normal=clothUnit(yarnBasis`).replace('#include <lights_fragment_begin>',`
      if(g_kind==FAB_LEATHER){
        material.specularColor*=.77;
        material.specularF90*=.58;
      }
      #include <lights_fragment_begin>`).replace('#include <opaque_fragment>',`
      if(g_diagnostic==0){
        if(!gl_FrontFacing)outgoingLight*=.26;
        if(motoThread){
          float pitch=vFabricUV.x*298.;
          outgoingLight*=1.-clothResolved(vec2(pitch,0.))*.78*smoothstep(.3,.85,sin(6.283185*pitch));
        }
      }
      #include <opaque_fragment>`)
  }
}
