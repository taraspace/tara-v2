import * as T from 'three'
import {crownShadows} from './crown-shadows.js'
import {dentalColors} from '../head/dental-color.js'
import {normals} from '../math/mesh.js'
import {buildDentition} from '../head/dentition.js'
import {tongueFit} from '../head/tongue-fit.js'
import {posedJaws} from '../head/dental-frame.js'
import {materialSlot} from '../studio/material-slots.js'
import {dentalDefaults} from './head-properties.js'

// The face rig animates the tongue and throat independently of the arches.
// Keep only their UV islands, never the crowns or gingiva from the DNA.
function oralCavity({toothUV,teeth}){
  const ids=[],index=[],map=new Map()
  for(let i=0;i<teeth.length;i+=3){
    const tri=teeth.subarray(i,i+3)
    if(tri.some(v=>toothUV[v*2+1]>=.6))continue
    for(const v of tri){
      if(!map.has(v)){map.set(v,ids.length);ids.push(v)}
      index.push(map.get(v))
    }
  }
  return {ids,index}
}

// Keep the portable vertex colors free of lighting. Restrict the studio
// lamps to the moving lip aperture in the viewport only.
function oralMaterial(){
  const mat=new T.MeshPhysicalMaterial({name:'Enamel and gums',vertexColors:true,side:T.DoubleSide,roughness:.28,ior:1.48})
  const centre=new T.Vector3(),opening=new T.Vector2()
  const shadow=crownShadows(),wear={value:0}
  mat.onBeforeCompile=p=>{
    p.uniforms.lipCentre={value:centre}
    p.uniforms.toothWear=wear
    p.uniforms.opening={value:opening}
    p.vertexShader='attribute vec4 tissue; attribute vec3 restPoint; varying vec4 bio; varying vec3 coord; uniform vec3 lipCentre; varying vec3 localMouth;\n'+p.vertexShader
      .replace('#include <begin_vertex>','#include <begin_vertex>\nlocalMouth=position-lipCentre; bio=tissue; coord=restPoint;')
    shadow.compile(p)
    p.fragmentShader=`
      varying float blocked;
      varying vec4 bio;
      varying vec3 coord;
      float grain(vec3 p){
        p=fract(p*vec3(.1031,.1030,.0973));
        p+=dot(p,p.yxz+33.33);
        return fract((p.x+p.y)*p.z);
      }
      float cloud(vec3 p){
        vec3 i=floor(p),f=fract(p);
        f=f*f*(3.-2.*f);
        vec3 k=vec3(0.,1.,0.);
        return mix(mix(mix(grain(i),grain(i+k.yxx),f.x),mix(grain(i+k),grain(i+k.yyx),f.x),f.y),
                   mix(mix(grain(i+k.xxy),grain(i+k.yxy),f.x),mix(grain(i+k.xyy),grain(i+1.),f.x),f.y),f.z)-.5;
      }
      uniform mat4 modelViewMatrix;
      uniform vec2 opening;
      uniform float toothWear;
      varying vec3 localMouth;
      float oralLight(vec3 dir){
        vec3 l=normalize((vec4(dir,0.)*modelViewMatrix).xyz);
        float travel=max(0.,-localMouth.z)/max(.0001,l.z);
        vec2 hit=localMouth.xy+travel*l.xy;
        return (1.-smoothstep(.55,1.45,length(hit/opening)))*smoothstep(.03,.4,l.z);
      }
    `+p.fragmentShader
      .replace('#include <color_fragment>',`#include <color_fragment>
        float hard=1.-step(.5,bio.x);
        float tongue=step(1.5,bio.x)*(1.-smoothstep(2.,3.,bio.x));
        float wet=1.-hard;
        float striae=cloud(coord*vec3(4.2,1.16,3.3));
        float mottling=cloud(coord*1.55);
        float pits=cloud(coord*5.9);
        float film=cloud(coord*11.);
        float fleck=cloud(coord*vec3(.73,1.5,.75));
        float marble=cloud(coord*vec3(.58,.41,.57));

        float tissueMask=step(.5,bio.x)*(1.-step(1.5,bio.x));
        float junction=1.-smoothstep(.075,1.07,bio.w);
        float fluid=tissueMask*junction;
        float collar=hard*(1.-smoothstep(.025,1.31,bio.w));
        float edge=smoothstep(.46,.93,abs(bio.z));
        // Scratches disperse the concentrated highlight on a worn edge.
        float abraded=toothWear*hard*(1.-smoothstep(.12,.86,bio.y));
        vec3 body=diffuseColor.rgb;
        if(hard>.5){
          // Dentin is visible through the warmer cervical third. The edge has
          // a cooler transparent band with a thin line of reflected light.
          float lobes=cos(8.7*bio.z+coord.x*.14+.31*fleck);
          float core=smoothstep(-.017,.213,bio.y+.014*lobes+.021*fleck)*(1.-.32*edge);
          float depth=clamp(.43+.55*core-.11*edge+.066*striae+.085*fleck,0.,1.);
          vec3 ivory=body*vec3(1.045,1.003,.969);
          ivory*=1.+vec3(.018,.03,.052)*marble;
          vec3 glaze=body*vec3(.834,.912,.987);
          vec3 layered=mix(glaze,ivory,depth);
          float band=sin(22.*bio.y+2.*bio.z*bio.z+1.4*fleck+coord.x*.32);
          float pigment=1.+.024*striae+.045*mottling+.063*fleck+.092*pits+.067*film+.011*band+.049*marble;
          float halo=exp(-pow(abs(bio.y-.029)*33.,2.));
          diffuseColor.rgb=layered*pigment*(1.+halo*.035);
          // Warm bounce at the neck follows the local gingival margin.
          diffuseColor.rgb*=mix(vec3(1.),vec3(1.016,.921,.78),collar);
          // A thin meniscus softens the junction between enamel and gum.
          float margin=max(0.,bio.w+.08*fleck+.034*pits);
          float bridge=1.-smoothstep(.04,.757,margin);
          diffuseColor.rgb=mix(diffuseColor.rgb,body*vec3(.71,.35,.29),.608*bridge);
        }else{
          diffuseColor.rgb*=vec3(1.)+vec3(.12,.16,.21)*mottling+.23*pits+.33*film+.082*fleck;
          if(bio.x<1.5){
            float root=1.-bio.z;
            float fibres=cloud(coord*vec3(2.7,.76,1.94));
            diffuseColor.rgb*=1.+.119*fibres+.136*fleck+.102*root+.19*marble;
            // Thin wet tissue at a tooth reflects warm light back into the enamel.
            diffuseColor.rgb*=mix(vec3(1.),vec3(1.14,1.28,1.22),fluid);
            diffuseColor.rgb+=vec3(.022,.013,.009)*fluid*fluid;
          }
          float groove=exp(-pow(abs(coord.x+.35*fleck)*.98,2.));
          diffuseColor.rgb*=1.-.20*groove*tongue;
          diffuseColor.rgb*=mix(vec3(1.),vec3(1.103,1.022,.917)*(1.+.098*film+.27*pits+.136*fleck),tongue);
          diffuseColor.rgb+=vec3(.006,.003,.002)*(1.-tongue)*(1.-step(1.5,bio.x))*smoothstep(.4,.84,-bio.y);
        }
        float recess=1.-smoothstep(.003,.034,-localMouth.z);
        float aperture=length(localMouth.xy/(opening*vec2(1.11,1.65)));
        float tongueEdge=smoothstep(6.,21.,abs(coord.x));
        diffuseColor.rgb*=1.-.34*tongueEdge*tongue;
        float depthLight=1.-smoothstep(.012,.044,-localMouth.z);
        float falloff=mix(.79,1.,depthLight)*(1.-.36*smoothstep(.53,1.13,aperture));
        float cheek=smoothstep(14.,28.,abs(coord.x));
        float behind=1.-smoothstep(-7.,11.,coord.z);
        float flankShadow=cheek*(.082+.121*behind);
        falloff*=1.-flankShadow*(hard+.48*tissueMask);
        // Indirect illumination is warmer near the gum.
        diffuseColor.rgb*=vec3(1.)-vec3(.623,.68,.693)*blocked;
        float nearGum=(.32+.68*cheek)*(collar+fluid);
        falloff*=1.-.086*nearGum;
        float incisal=1.-smoothstep(.08,.47,bio.y);
        float cervical=smoothstep(.52,.95,bio.y)*hard;
        falloff*=1.-.107*cervical;
        falloff*=1.-.036*hard*cheek;
        float openSky=smoothstep(.011,.025,opening.y);
        float cusp=incisal*hard*(1.-smoothstep(1.,18.,coord.z));
        falloff*=1.+cusp*openSky*.81;
        float lowerArch=1.-smoothstep(-1.,.5,coord.y);
        falloff*=1.-.16*cheek*(1.-lowerArch)*hard+.072*lowerArch*cheek*hard;
        falloff*=mix(1.,.94+.093*recess,hard);
        // Gently limit the contrast across a curved tooth at small apertures.
        diffuseColor.rgb*=mix(falloff,1.,.38*tongue);
        float sideWall=smoothstep(.008,.032,abs(localMouth.x));
        // Lateral crowns receive soft secondary light from the tissues.
        // The same pigments continue to tint that indirect component.
        float sideLight=smoothstep(9.,22.,abs(coord.x));
        float molar=sideLight*(1.-smoothstep(-5.,8.,coord.z));
        float thin=incisal*hard*(1.-.78*abraded);
        float softEdge=smoothstep(.51,.99,abs(bio.z))*hard;
        diffuseColor.rgb*=1.-(.054+.138*cheek)*softEdge;
        float throat=smoothstep(2.,3.,bio.x);
        diffuseColor.rgb*=mix(vec3(1.),vec3(1.33,1.6,1.74),sideWall*throat);
      `)
      .replace('#include <roughnessmap_fragment>',`
        float roughnessFactor=clamp(roughness+.172*abraded+.025*hard*lowerArch+mix(-.033,-.031,wet)+.056*film+.059*pits+.024*striae+.029*fluid,.13,.55);
      `)
      .replace('#include <normal_fragment_maps>',`
        // Physical surface gradient, anchored in the rest pose.
        float height=mix(.0059*striae+.004*mottling+.0022*pits,
          (.022+.008*tongue)*pits+.011*film+.011*mottling,wet);
        float meniscus=1.-smoothstep(.01,.32,bio.w);
        height+=.031*meniscus*(tissueMask+hard);
        vec3 u=dFdx(-vViewPosition)*1000.,v=dFdy(-vViewPosition)*1000.;
        vec3 a=cross(v,normal),b=cross(normal,u);
        float det=dot(u,a);
        vec3 slope=(dFdx(height)*a+dFdy(height)*b)*sign(det)/max(.0001,abs(det));
        normal=normalize(normal-slope);
      `)
      .replace('#include <lights_physical_fragment>',`#include <lights_physical_fragment>
        float shine=(1.-smoothstep(2.,2.5,bio.x))*mix(.817,1.79,wet)*mix(.48,1.,recess);
        float lower=1.-smoothstep(-1.,.2,coord.y);
        shine*=(1.-.65*collar-.52*fluid)*(1.-.60*lower*hard-.75*tongue-.705*lower*tissueMask);
        shine*=1.-.63*blocked;
        shine*=1.-.785*abraded;
        material.specularColor*=shine;
        material.specularF90*=shine;
      `)
      .replace('#include <lights_fragment_begin>',`
        vec3 soft=vec3(0.);
        vec3 filmLight=vec3(0.);
        vec3 up=normalize(mat3(modelViewMatrix)*vec3(0.,1.,0.));
        vec3 archDir=normalize(mat3(modelViewMatrix)*vec3(coord.x,2.,max(4.,coord.z)));
        `+T.ShaderChunk.lights_fragment_begin.replaceAll('RE_Direct( directLight,',`
          // Use the illuminated colour after the renderer has applied
          // attenuation and shadowing. This also lets spotlights reach teeth.
          {
            vec3 dir=directLight.direction;
            float gate=oralLight(dir);
            vec3 incoming=directLight.color*gate;
            float wrap=saturate((dot(normal,dir)+.51)/1.51);
            float scatter=.74*wrap+.26*saturate(dot(archDir,dir));
            soft+=incoming*scatter;
            vec3 reflected=reflect(-geometryViewDir,normal);
            vec3 across=normalize(cross(up,dir)+vec3(.0001));
            vec2 delta=vec2(dot(across,reflected),dot(cross(dir,across),reflected));
            vec2 pen=delta/vec2(.11,.196);
            float disk=exp(-dot(pen,pen))*smoothstep(.6,.94,dot(dir,reflected));
            filmLight+=incoming*disk;
            directLight.color=incoming;
          }
          RE_Direct( directLight,`))
      .replace('#include <lights_fragment_end>',`#include <lights_fragment_end>
        reflectedLight.indirectDiffuse*=mix(.287,.80,smoothstep(-.046,-.002,localMouth.z));
        float facing=saturate(dot(normal,geometryViewDir));
        float grazing=1.-smoothstep(.05,.86,facing);
        float diffuseWeight=mix(.245,.47,tissueMask)+.34*collar+.31*fluid+.45*thin*grazing;
        reflectedLight.directDiffuse=mix(reflectedLight.directDiffuse,soft*BRDF_Lambert(diffuseColor.rgb),diffuseWeight);
        reflectedLight.directSpecular+=filmLight*.049*shine*smoothstep(.04,.53,dot(normal,geometryViewDir));
        reflectedLight.indirectSpecular*=mix(.25,.80,recess)*(1.-.58*collar);
        vec3 scatterTint=mix(vec3(.84,.87,.91),vec3(1.12,1.19,1.13),tissueMask);
        reflectedLight.directDiffuse*=mix(vec3(1.),scatterTint,grazing*(hard*.57+fluid));
        float bounced=.40*(sideLight+.21*molar)*hard*(1.-.44*blocked);
        reflectedLight.indirectDiffuse*=1.+bounced*vec3(1.,1.01,1.06);
        reflectedLight.directDiffuse*=1.+bounced*.45*vec3(.97,1.,1.064);
        reflectedLight.indirectDiffuse*=1.+tongue*openSky*.09;
        reflectedLight.indirectDiffuse*=1.-.020*hard*(1.-sideLight)*(1.-lowerArch);
        // Reduce the black seam a single opaque interface would otherwise produce.
        reflectedLight.indirectDiffuse+=diffuseColor.rgb*vec3(.058,.052,.045)*(fluid+collar)*recess;
        reflectedLight.indirectDiffuse+=vec3(.008,.0026,.0023)*tongue*(.43+.57*tongueEdge);
        reflectedLight.indirectDiffuse+=vec3(.0031,.00089,.00085)*throat*(.69+.22*fleck+.47*sideWall);`)
  }
  function light(a){
    const top=12104*3,low=12071*3,left=6135*3,right=12074*3
    centre.set((a[left]+a[right])/2,(a[top+1]+a[low+1])/2,(a[top+2]+a[low+2])*.35+(a[left+2]+a[right+2])*.15)
    opening.set(Math.max(.004,Math.abs(a[left]-a[right])*.54),Math.max(.002,Math.abs(a[top+1]-a[low+1])*.5-.003))
  }
  return {mat,light,shadow,wear}
}

export function dentition(group,head){
  const {mat,light,shadow,wear}=oralMaterial(),cavity=oralCavity(head.layout)
  const mesh=new T.Mesh(new T.BufferGeometry(),mat)
  mesh.name='Teeth';mesh.receiveShadow=true;group.add(mesh)
  let key,appearance,shape,previous
  const p=new T.Vector3(),cache={}
  function restPoints(g,current){
    shadow.fit(g,shape)
    wear.value=current.dentition?.wear??0
    g.userData.dental={arches:shape.arches,cavity:cavity.ids,wear:wear.value}
    const a=g.attributes.restPoint
    const set=(i,v,j)=>a.setXYZ(i,1000*v[j],1000*v[j+1]-1536,1000*v[j+2]-92)
    for(let j=0;j<shape.positions.length;j+=3)set(j/3,shape.positions,j)
    for(const [i,id] of cavity.ids.entries())set(i+shape.positions.length/3,current.layout.teethBase,id*3)
    a.needsUpdate=true
  }
  function rebuild(current){
    const g=mesh.geometry
    shape=buildDentition(current.dentition,cache)
    if(g.index){
      g.attributes.tissue.array.set(shape.tissue);g.attributes.tissue.needsUpdate=true
      restPoints(g,current)
      return
    }
    const offset=shape.positions.length/3,n=offset+cavity.ids.length
    const positions=new T.BufferAttribute(new Float32Array(n*3),3).setUsage(T.DynamicDrawUsage)
    g.setAttribute('position',positions)
    g.setAttribute('normal',new T.BufferAttribute(new Float32Array(n*3),3).setUsage(T.DynamicDrawUsage))
    const colors=new T.BufferAttribute(new Float32Array(n*3),3)
    g.setAttribute('color',colors)
    const bio=new T.BufferAttribute(new Float32Array(n*4),4)
    bio.array.set(shape.tissue)
    g.setAttribute('tissue',bio)
    g.setAttribute('restPoint',new T.BufferAttribute(new Float32Array(n*3),3))
    restPoints(g,current)
    for(const [i,id] of cavity.ids.entries()){
      const wet=T.MathUtils.smoothstep(current.layout.toothUV[2*id+1],.368,.42)
      bio.setXYZW(offset+i,3-wet,0,0,0)
      colors.setXYZ(offset+i,.044+.226*wet,.004+.067*wet,.005+.063*wet)
    }
    g.setIndex([...shape.indices,...cavity.index.map(i=>offset+i)])
  }
  return {
    update(current,look={}){
      if(!current)return
      const next=JSON.stringify(current.dentition??{})
      const slot=materialSlot(look,'Teeth'),style=JSON.stringify([look.creatorDental,slot])
      const g=mesh.geometry
      if(next!==key){rebuild(current);key=next;previous=appearance=undefined}
      if(style!==appearance){
        const strength=slot?.strength??0
        mat.roughness=T.MathUtils.lerp(.27,slot?.roughness??.27,strength)
        mat.specularIntensity=T.MathUtils.lerp(.42,slot?.specular??.42,strength)
        dentalColors(shape,g.attributes.color,look.creatorDental??dentalDefaults,slot)
        appearance=style
      }
      light(current.anchor)
      if(previous===current.teeth)return
      previous=current.teeth
      const dst=g.attributes.position.array
      const jaws=posedJaws(current,current.teeth,shape)
      shadow.pose(jaws)
      for(const [i,{start,end}] of shape.arches.entries()){
        const m=jaws[i]
        for(let j=start*3;j<end*3;j+=3)p.fromArray(shape.positions,j).applyMatrix4(m).toArray(dst,j)
      }
      let k=shape.positions.length
      const fit=tongueFit(current,current.teeth,jaws,shape)
      for(const id of cavity.ids){
        fit(p,id).toArray(dst,k)
        k+=3
      }
      g.attributes.position.needsUpdate=true
      normals(dst,g.index.array,g.attributes.normal.array)
      g.attributes.normal.needsUpdate=true
      g.computeBoundingSphere()
      if(g.boundingBox)g.computeBoundingBox()
    },
    dispose(){mesh.removeFromParent();mesh.geometry.dispose();mat.dispose()}
  }
}
