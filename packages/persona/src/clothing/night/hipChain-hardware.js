import {Vector3} from 'three'
import {bell,mix,smooth} from '../sand-finish.js'
import {installMetal} from '../metal.js'

export const leather={name:'Leather',fabric:'leather',color:'#131316',
  material:{roughness:.445,weaveTiling:25,weaveNormalStrength:.41,weaveContrast:.23}}

export const nickel={name:'Hardware',fabric:'leather',color:'#d5d2cb',
  material:{metalness:.97,roughness:.215,weaveContrast:0,weaveNormalStrength:0}}

// The axis sets the plane of the wire loop. Roll each cross-section
// around the averaged tangent, sharing normals through the closing link.
export function wire(b,name,path,axis,radius,sides=8,loop=true,shade=null){
  const n=path.length,start=b.regions.length
  let distance=0
  for(let i=0;i<n;i++){
    const end=path[(i+1)%n],prev=path[(i+n-1)%n]
    if(i)distance+=path[i].distanceTo(prev)
    const t=(loop||i<n-1?end:path[i]).clone().sub(loop||i?prev:path[i]).normalize()
    const v=new Vector3().crossVectors(t,axis).normalize()
    const u=new Vector3().crossVectors(v,t)
    for(let j=0;j<sides;j++){
      const a=j*2*Math.PI/sides
      const p=path[i].clone().addScaledVector(u,radius*Math.cos(a)).addScaledVector(v,radius*Math.sin(a))
      const id=b.vertex(name,p,distance,radius*a)
      if(shade)b.occlusion[id]=shade(i,a,p)
    }
  }
  for(let i=0;i<(loop?n:n-1);i++)for(let j=0;j<sides;j++){
    const a=start+i*sides,c=start+((i+1)%n)*sides,k=(j+1)%sides
    b.quad(a+j,a+k,c+k,c+j)
  }
}

// Equal distances along the cut keep hardware evenly spaced as the
// horizontal section changes curvature from the front to the hips.
export function spaced(curve,steps=128){
  const lengths=[0]
  let prev=curve(0)
  for(let i=1;i<=steps;i++){
    const p=curve(i/steps)
    lengths.push(lengths[i-1]+prev.distanceTo(p))
    prev=p
  }
  const length=lengths[steps]
  function at(f){
    const d=Math.max(0,Math.min(1,f))*length
    let l=0,h=steps
    while(l+1<h){
      const m=(l+h)>>1
      if(lengths[m]<d)l=m
      else h=m
    }
    return (l+(d-lengths[l])/(lengths[h]-lengths[l]))/steps
  }
  return {at,length}
}

export function finish(material,region){
  const compile=material.onBeforeCompile
  if(region==='whole'||region==='tails'){
    // Fine scuffing on the grain and longer compression marks from the
    // rolling direction. Keep user-provided maps authoritative.
    material.customProgramCacheKey=()=>'humanoit-belt-leather-'+region
    material.onBeforeCompile=shader=>{
      compile(shader)
      shader.fragmentShader=shader.fragmentShader.replace('#include <lights_physical_fragment>',`
        if(g_kind==FAB_LEATHER){
          vec2 scaled=vFabricUV*vec2(313.,590.);
          vec2 cell=floor(scaled),t=smoothstep(0.,1.,fract(scaled));
          float grain=mix(mix(clothRandom(cell),clothRandom(cell+vec2(1.,0.)),t.x),
            mix(clothRandom(cell+vec2(0.,1.)),clothRandom(cell+1.),t.x),t.y)-.5;
          float scratches=clothRandom(floor(scaled*vec2(.52,7.)))-.5;
          float variation=.5*grain+scratches*clothResolved(scaled*vec2(.52,7.));
          if(!g_colorMapSet)diffuseColor.rgb*=1.+.61*variation;
          if(!g_roughnessMapSet)roughnessFactor=clamp(roughnessFactor+.15*variation,.1,1.);
        }
        #include <lights_physical_fragment>
        // Compressed, unfinished straps return a wider, weaker highlight.
        if(g_kind==FAB_LEATHER)material.specularColor*=${region==='tails'?'.28':'.76'};
      `)
    }
    return
  }
  material.customProgramCacheKey=()=>'humanoit-belt-nickel'
  material.onBeforeCompile=shader=>{
    compile(shader)
    installMetal(shader)
    // Burnished nickel has a dark, recessed bore. Reduce reflections
    // where neighbouring surfaces block the studio, including inside
    // the eyelets. Vary the polish along the rolling direction.
    shader.fragmentShader=shader.fragmentShader.replace('#include <lights_physical_fragment>',`
      if(!g_roughnessMapSet){
        float grain=clothRandom(floor(vFabricUV*vec2(540.,2500.)))-.5;
        roughnessFactor=clamp(roughnessFactor+.09*grain+.27*vOcclusion,.06,1.);
      }
      #include <lights_physical_fragment>
    `).replace('#include <opaque_fragment>',`
      if(g_diagnostic==0){
        vec3 polished=outgoingLight*mix(vec3(.38),vec3(1.4),smoothstep(vec3(.04),vec3(.34),outgoingLight));
        outgoingLight=mix(outgoingLight,polished*(1.-.989*vOcclusion),metalnessFactor);
      }
      #include <opaque_fragment>
    `)
  }
}

// In deep flexion the thigh pushes the lower edge of the belt up the
// pelvis. Lift only the compressed front arc, blending across the fly
// when one leg is raised. The sides remain anchored at the hips.
export function liftFront(cut,ref,frame,body,p,height,depth,spread){
  const joint=name=>new Vector3().fromArray(frame.joints,3*body.jointNames.indexOf(name))
  const left=joint('thigh_l'),right=joint('thigh_r')
  const forward=left.clone().sub(right).cross(new Vector3(0,1,0)).normalize()
  const flex=(side,hip)=>smooth((joint('calf_'+side).sub(hip).normalize().dot(forward)-.43)/.31)
  const l=flex('l',left),r=flex('r',right)
  if(!l&&!r)return
  const pelvis=new Vector3().fromArray(ref.joints,3*body.jointNames.indexOf('pelvis'))
  const mm=(ref.stature||169)/169000
  for(let i=0;i<p.length;i+=3){
    const x=(cut.positions[i]-pelvis.x)/mm,z=(cut.positions[i+2]-pelvis.z)/mm
    if(z<=28||Math.abs(x)>154)continue
    const t=(cut.positions[i+1]-pelvis.y)/mm
    const amount=mm*mix(r,l,smooth((x+45)/90))*smooth((z-28)/35)
      *smooth((154-Math.abs(x))/26)*bell(t/spread)
    p[i]+=amount*forward.x*depth
    p[i+1]+=amount*height
    p[i+2]+=amount*forward.z*depth
  }
}
