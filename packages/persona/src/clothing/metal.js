import {MeshStandardMaterial} from 'three'

// The studio uses direct lights without an environment map. Add reflected
// softboxes just to the metal, retaining the stage's lighting and shadows.
// The exported standard material uses the destination scene's reflections.
export function createMetal(finish){
  const material=new MeshStandardMaterial({name:'whole'})
  material.customProgramCacheKey=()=>'humanoit-polished-metal'
  material.onBeforeCompile=shader=>installMetal(shader,!!material.defines.BAND_OCCLUSION)
  return updateMetal(material,finish)
}
export function installMetal(shader,stack=false){
    if(stack){
      shader.surfaceInputs={access:'1.-saturate(vBandOcclusion)'}
      shader.vertexShader='attribute float bandOcclusion; varying float vBandOcclusion;\n'+
        shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nvBandOcclusion=bandOcclusion;')
      shader.fragmentShader='varying float vBandOcclusion;\n'+shader.fragmentShader
    }
    shader.fragmentShader=shader.fragmentShader.replace('#include <opaque_fragment>',`
      vec3 metalEye = isOrthographic ? vec3(0.,0.,1.) : normalize(vViewPosition);
      vec3 ray = inverseTransformDirection(reflect(-metalEye,normal),viewMatrix);
      float blur = 0.016 + 0.45 * roughnessFactor * roughnessFactor;
      float studio = 0.014 + 0.23*smoothstep(-0.18,0.54,ray.y);
      studio += 0.13*smoothstep(0.4,0.95,-ray.y);
      float panels = 1.0-smoothstep(0.18-blur,0.18+blur,abs(ray.x+0.55));
      panels *= 0.87*smoothstep(-0.68,-0.68+blur,ray.y);
      panels += 1.15*(1.0-smoothstep(0.08-blur,0.08+blur,abs(ray.x-0.55+ray.y*0.16)));
      panels += 0.58*(1.0-smoothstep(0.14-blur,0.14+blur,abs(ray.y-0.68)));
      panels += 0.38*(1.0-smoothstep(0.12-blur,0.12+blur,abs(ray.z+0.51)));
      panels += 0.93*(1.0-smoothstep(0.047-blur,0.047+blur,abs(ray.y+0.35+ray.z*0.18)));
      // Fine links reflect a narrower strip of the softbox. Keep the
      // shadow between glints when a link covers only a few pixels.
      #ifdef CLOTH_LINKS
        studio = mix(0.42*studio+1.52*panels,0.18,roughnessFactor);
      #else
        studio = mix(studio+panels,0.23,roughnessFactor);
      #endif
      vec3 silver = outgoingLight + diffuseColor.rgb * studio;
      outgoingLight = mix(outgoingLight, silver / (1.0 + 0.65 * silver), metalnessFactor);
      ${stack?'outgoingLight*=1.0-vBandOcclusion;':''}
      #include <opaque_fragment>
    `)
}
export function updateMetal(material,{color,metalness,roughness},stack=false){
  if(stack!==!!material.defines.BAND_OCCLUSION){
    if(stack)material.defines.BAND_OCCLUSION=1
    else delete material.defines.BAND_OCCLUSION
    material.needsUpdate=true
  }
  material.color.set(color)
  material.metalness=metalness
  material.roughness=roughness
  return material
}
