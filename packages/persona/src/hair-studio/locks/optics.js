import {N,stride} from '../curves.js'
import {bakeSheen} from './optics-sheen.js'
export {neutralSheen} from './optics-sheen.js'

// Bake light reach in the fitted lock's own frame. A voxel stores projected
// fiber area / voxel face area. The reference extinction width represents
// the optical mass of a strand and stays independent of its drawn diameter.
const extinctionWidth=.000055
const reach=.055

export function densityGrid(out,{size,cell:fixedCell,origin,data:buffer,padding=0,minSize=0}={}){
  const low=[Infinity,Infinity,Infinity],high=[-Infinity,-Infinity,-Infinity]
  for(let i=0;i<out.length;i+=3)for(let d=0;d<3;d++){
    low[d]=Math.min(low[d],out[i+d])
    high[d]=Math.max(high[d],out[i+d])
  }
  const span=high.map((v,d)=>v-low[d])
  // A moving shadow reuses one fixed-size texture. Anchor to the fitted
  // lattice until motion exceeds the extra guard cells on either side.
  const cell=size?Math.max(fixedCell,...span.map((x,i)=>x/(size[i]-4))):Math.max(.005,Math.max(...span)/96)
  const [w,h,l]=size??span.map(x=>Math.max(minSize,Math.ceil(x/cell)+4+2*padding))
  const plane=w*h,data=buffer?buffer.fill(0):new Float32Array(plane*l)
  const [ox,oy,oz]=low.map((v,i)=>size?
    Math.min(v-1.01*cell,Math.max(origin[i],high[i]-(size[i]-2.01)*cell)):v-(1+padding)*cell)
  const scale=1/cell
  // Splat segments by length so sparse long chords and densely sampled
  // bends give the same shadow. Taper the extinction near the tips too.
  for(let p=0;p<out.length;p+=stride)for(let j=1;j<N;j++){
    const k=p+3*j
    const x=(out[k-3]-ox)*scale,y=(out[k-2]-oy)*scale,z=(out[k-1]-oz)*scale
    const dx=(out[k]-out[k-3])*scale,dy=(out[k+1]-out[k-2])*scale,dz=(out[k+2]-out[k-1])*scale
    const length=Math.sqrt(dx*dx+dy*dy+dz*dz),steps=Math.ceil(length)
    if(!steps)continue
    const tip=Math.max(0,((j-.5)/(N-1)-.69)/.31)
    const amount=length*extinctionWidth*scale*(1-.95*tip*tip*(3-2*tip))/steps
    for(let s=0;s<steps;s++){
      const t=(s+.5)/steps
      const a=x+t*dx,b=y+t*dy,c=z+t*dz
      const i=(a|0)+w*(b|0)+plane*(c|0)
      const u=a-(a|0),v=b-(b|0),f=c-(c|0)
      const near=amount*(1-f),far=amount*f
      data[i]+=near*(1-u)*(1-v)
      data[i+1]+=near*u*(1-v)
      data[i+w]+=near*(1-u)*v
      data[i+w+1]+=near*u*v
      data[i+plane]+=far*(1-u)*(1-v)
      data[i+plane+1]+=far*u*(1-v)
      data[i+plane+w]+=far*(1-u)*v
      data[i+plane+w+1]+=far*u*v
    }
  }
  return {data,w,h,l,ox,oy,oz,scale}
}

function densityField(out){
  const {data,w,h,l,ox,oy,oz,scale}=densityGrid(out),plane=w*h
  // Start close to the lock's surface. The short rays measure neighboring
  // hair that generally moves with it, not a permanent world-space shadow.
  return function visibility(centers,k,axis,sign,radius){
    const x=(centers[k]-ox)*scale,y=(centers[k+1]-oy)*scale,z=(centers[k+2]-oz)*scale
    const dx=axis[k]*sign,dy=axis[k+1]*sign,dz=axis[k+2]*sign
    const start=.5+.65*radius*scale,end=start+reach*scale
    let depth=0
    for(let t=start;t<end;t++){
      const a=x+t*dx,b=y+t*dy,c=z+t*dz
      if(a<0||b<0||c<0||a>=w-1||b>=h-1||c>=l-1)break
      const i=(a|0)+w*(b|0)+plane*(c|0)
      const u=a-(a|0),v=b-(b|0),f=c-(c|0)
      const near=(1-v)*(data[i]*(1-u)+data[i+1]*u)+v*(data[i+w]*(1-u)+data[i+w+1]*u)
      const far=(1-v)*(data[i+plane]*(1-u)+data[i+plane+1]*u)+
        v*(data[i+plane+w]*(1-u)+data[i+plane+w+1]*u)
      depth+=(near*(1-f)+far*f)*(1-(t-start)/(end-start))
      if(depth>6)return 0
    }
    return Math.exp(-depth)
  }
}

// One RGBA8 texel per station, in +N, -N, +B, -B order. No camera, dye or
// light enters this bake. The renderer rotates these axes with each lock.
export function bakeOptics(input,clusters,frames){
  const count=clusters.groups.length*N
  const visibility=new Uint8Array(count*4)
  if(!count)return {visibility,sheen:new Uint8Array()}
  const {centers,normals,binormals,radii}=frames
  const trace=densityField(input.out)
  const row=new Float32Array(N)
  for(let i=0;i<count;i+=N)for(let d=0;d<4;d++){
    const axis=d<2?normals:binormals,sign=d%2?-1:1
    for(let j=0;j<N;j++)row[j]=trace(centers,(i+j)*3,axis,sign,radii[2*(i+j)+(d>>1)])
    for(let j=0;j<N;j++){
      const smooth=(row[Math.max(0,j-1)]+2*row[j]+row[Math.min(N-1,j+1)])*.25
      visibility[(i+j)*4+d]=Math.round(255*smooth)
    }
  }
  return {visibility,sheen:bakeSheen(clusters.groups,frames,visibility)}
}

export const hairGLSL=`
float hairDirectionalVisibility(vec4 vis, vec3 lightVS, vec3 frameN, vec3 frameB){
  vec2 axis=vec2(dot(lightVS,frameN),dot(lightVS,frameB));
  vec2 side=mix(vis.yw,vis.xz,step(vec2(0.),axis));
  // A light along the lock sees no preferred side.
  vec2 w=axis*axis;
  return clamp(dot(w,side)+(1.-w.x-w.y)*dot(vis,vec4(.25)),0.,1.);
}

// A broad direction shared by nearby fibers, transported in the deformed
// frame. Keep more of the individual tangent where curls cross or diverge.
vec3 hairSheenTangent(vec4 silk,mat3 frame,vec3 tangent){
  vec2 slope=(255.*silk.rg-128.)/255.;
  vec3 axis=frame*vec3(slope,sqrt(max(0.,1.-dot(slope,slope))));
  float blend=.40+.33*smoothstep(.4,.94,silk.b);
  return normalize(mix(tangent,axis,blend*smoothstep(.0,.65,dot(tangent,axis))));
}
float hairSheenVisibility(vec4 silk,float reach){
  return mix(reach,silk.a,.24);
}

float hairStrandTaper(float t){
  // Match the extinction used by the exposure bake. Analytic pixel
  // coverage already makes a thin cylinder increasingly transparent.
  return 1.-.95*smoothstep(.69,1.,t);
}
float hairStrandOpacity(float t,float seed){
  // Feather just the last two to three stations. Vary the onset per
  // strand so a whole lock does not terminate in a single visible band.
  return 1.-smoothstep(.887+.041*seed,1.,t);
}

// Atlas fibers already taper geometrically. Feather the final texels only
// after scaling their optical depth to keep the core weight independent.
float hairCoverage(float rawCoverage,float t,float depth,float density){
  if(density<=0.)return 0.;
  float alpha=density==1.?rawCoverage:1.-pow(max(0.,1.-rawCoverage),density);
  return alpha*(1.-smoothstep(.912+.019*depth,1.,t));
}

// Linear-light approximation of reflection, transmission and internal
// reflection. The narrow and broad lobes share the moving direction field.
// Their projected width grows with local angular variance at crossings.
vec3 hairLighting(vec3 tint,vec3 tangentVS,vec3 normalVS,vec3 viewVS,vec3 lightVS,
                  float gloss,float rootDark,float tipLight,float t,float seed,
                  float coherence,float depth,float visibility){
  float l=clamp(dot(tangentVS,lightVS),-1.,1.);
  float v=clamp(dot(tangentVS,viewVS),-1.,1.);
  float cosL=sqrt(max(.0,1.-l*l));
  float cosV=sqrt(max(.0,1.-v*v));
  float azimuth=clamp((dot(viewVS,lightVS)-v*l)/max(.14,cosL*cosV),-1.,1.);
  float front=.5+.5*azimuth;
  float facing=clamp(.52+.56*dot(normalVS,lightVS),.07,1.);
  float nv=dot(normalVS,viewVS);
  float outer=smoothstep(-.29,.62,nv);
  float root=1.-min(.88,1.33*rootDark)*(1.-smoothstep(.0,.22,t));
  float lengthGain=(1.+2.5*tipLight*t)*mix(1.,mix(.23,.35,outer),smoothstep(.32,.73,t));
  vec3 dye=max(tint,vec3(0.));
  vec3 color=dye*root*lengthGain*(1.+.07*(seed-.5));
  float pale=smoothstep(.02,.55,dot(dye,vec3(.2126,.7152,.0722)));
  float light=mix(.55,1.,visibility)*mix(.90,1.,depth);
  // Diffuse return in the interior is dyed twice. Light hair passes
  // more of this secondary light, while dark dyes retain deep shadows.
  float local=.16+.25*visibility+.11*outer;
  float incident=cosL*light*1.18*facing;
  vec3 bounce=color*sqrt(dye)*(.065+.18*(1.-visibility))*(.68+.32*cosL);
  vec3 body=color*(local+incident)+bounce;
  float h=.5*(v+l);
  float width=.245-.095*gloss+.16*(1.-coherence);
  float r=(h-.042)/width;
  float trt=(h+.109)/(width+.095);
  float tt=h/(width+.072);
  // Keep the primary glint neutral. Internal reflection picks up the
  // pigment and trails the glint as a broader, softer band.
  float sheen=gloss*light*cosL*(.64+.36*coherence)*(.23+.77*facing);
  vec3 reflection=.231*exp2(-r*r)*vec3(1.,.988,.966);
  vec3 internal=.285*exp2(-trt*trt)*sqrt(color);
  float forward=(1.-front)*(1.-front);
  float escape=mix(.11,.54,visibility)*(1.-.68*abs(nv));
  vec3 transmission=color*(.26+.72*exp2(-tt*tt))*forward*escape*cosL*(.68+.45*pale);
  body*=1.-.29*forward;
  // Extended studio source. Its broad, lower-energy band stays legible on
  // black hair and shares the same tangent on cards and individual fibers.
  float sky=dot(tangentVS,normalize(viewVS+vec3(.32,.58,.30)));
  vec3 softbox=vec3(.216,.231,.248)*exp2(-20.*sky*sky);
  return .86*(body+transmission+(reflection+internal)*(.22+.78*front)*sheen+
      softbox*gloss*light*(.22+.78*outer)*(.4+.6*front));
}
`
