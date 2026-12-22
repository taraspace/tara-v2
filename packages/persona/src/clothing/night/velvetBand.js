import {neckline,cord,sweep,tau} from './choker-fit.js'

export const clearance=.0004
const velvet={fabric:'velvet',color:'#090708',
  material:{roughness:.92,weaveNormalStrength:.17,weaveContrast:.09,
    specularStrength:.055,rimTransmission:.035,secondaryLobe:false}}
export const regions={
  whole:{...velvet,name:'Velvet ribbon',fit:{height:50,clearance:0,thickness:1.4}},
  piping:{...velvet,name:'Rolled edges',color:'#130e0f'}
}

// A short black pile absorbs most of the specular return face-on. At a
// grazing angle let the existing velvet fibre highlights show through.
export function finish(material){
  const base=material.onBeforeCompile
  material.customProgramCacheKey=()=>'humanoit-velvet-ribbon'
  material.onBeforeCompile=shader=>{
    base(shader)
    shader.fragmentShader=shader.fragmentShader.replace('#include <lights_physical_fragment>',`
      #include <lights_physical_fragment>
      if(g_kind==FAB_VELVET){
        vec2 pile=clothUV*vec2(3100.,2260.)*(g_weaveTiling/12.);
        float fleck=(clothRandom(floor(pile))-.5)*clothResolved(pile);
        float nap=mix(.14,.54,grazing*grazing)*(1.+1.4*fleck*g_weaveContrast);
        material.specularColor*=mix(nap,1.,metalnessFactor);
      }
    `)
  }
}

export function cut(b,body,frame,item){
  const {ring}=neckline(body,frame)
  const {height,thickness,clearance:extra}=item.regions.whole.fit
  const outline=[[0,0],[.2,-.97],[.65,-1],[1,-.97],[1.12,-.86],[1.26,0],[1.12,.86],[1,.97],[.65,1],[.2,.97]]
  const point=(a,depth,h)=>ring(a,.014+(height-50)*.00022-.012*Math.cos(a)+h*.0078,
    clearance+extra*.001+thickness*depth*.001)
  const n=96
  sweep(b,'whole',n,outline.length,(a,j)=>point(a+Math.PI,...outline[j]))
  for(const side of [-1,1])cord(b,'piping',Array.from({length:n},(_,i)=>point(i*tau/n,1,side*.91)),.00052)
}
