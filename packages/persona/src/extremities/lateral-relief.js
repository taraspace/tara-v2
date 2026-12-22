// The outside of the foot rolls from the shin to the fifth metatarsal.
// A chart projected onto the instep collapses this nearly vertical wall.
// Use overlapping, oblique sections in the mirrored 3D rest frame instead.
// Centre, longitudinal and transverse directions, two radii and height (mm).
const lobes=[
  [[168,43,7],[.30,-.67,.68],[-.10,.69,.72],15,32,2.18],
  [[171,46,28],[.30,-.67,.68],[-.10,.69,.72],7,15,-2.45],
  [[172,47,37],[.35,-.61,.71],[-.18,.70,.69],5,10,.5],
  [[182,25,38],[.35,-.42,.83],[-.33,.78,.54],8.5,19,2.38],
  [[179,36,49],[.35,-.42,.83],[-.33,.78,.54],8,17,-2.5],
  [[189,24,58],[.42,-.28,.86],[-.54,.69,.49],7,12,3.24],
  [[200,19,90],[.40,-.26,.88],[-.54,.71,.45],8,19,1.7],
  [[158,88,28],[.10,-.91,.41],[-.43,.34,.84],8.5,19,-1.6],
  [[158,77,37],[.02,-.58,.81],[-.47,.71,.52],7.5,17,1.25]
]

// Precompute the six distinct coefficients of each symmetric quadratic form.
// The short third radius confines a lobe to the near side of the foot.
const depth=1/(15*15)
const sections=lobes.map(([center,t,u,r,l,height])=>{
  const entry=(i,j)=>t[i]*t[j]*(1/(l*l)-depth)+u[i]*u[j]*(1/(r*r)-depth)+(i===j?depth:0)
  const diagonal=[entry(0,0),entry(1,1),entry(2,2)]
  const cross=[entry(0,1),entry(1,2),entry(2,0)]
  // The mesh carries the broad recess. Keep the higher crest mostly in
  // the normal so defining the ankle does not also widen its silhouette.
  const fraction=height<0?.4:.12
  return {center,diagonal,cross,height,fraction}
})
const ratio=x=>Number.isFinite(x)?Math.min(1,Math.max(0,x*.01)):0
export function lateralGain(d){
  return 1.2*ratio(d?.lateralChannel)*(1-.62*ratio(d?.cushion))
}
export function lateralDisplacement(x,y,z,gain){
  if(!gain||x<90||y>165||z>165)return 0
  let sum=0
  for(const {center,diagonal,cross,height,fraction} of sections){
    const a=x-center[0],b=y-center[1],c=z-center[2]
    const d=a*a*diagonal[0]+b*b*diagonal[1]+c*c*diagonal[2]
      +2*(a*b*cross[0]+b*c*cross[1]+c*a*cross[2])
    if(d<16)sum+=height*fraction*Math.exp(-d)
  }
  return sum*gain
}

const vector=a=>'vec3('+a.map(x=>x.toFixed(8)).join(',')+')'
// The signed height measures depth relative to the adjacent skin. Only
// the fraction of the gradient missing from the mesh belongs in the normal.
export const lateralGLSL=`
vec4 lateralLobe(vec3 p,vec3 diagonal,vec3 coupling,float fraction){
  vec3 d=p*diagonal+p.yzx*coupling+p.zxy*coupling.zxy;
  float h=exp(-dot(p,d));
  return vec4(h,(-2.*h*(1.-fraction))*d);
}
vec4 lateralProfile(vec3 q,float pixel,float gain){
  if(gain<=0.||pixel>=5.||q.x<90.||q.y>165.||q.z>165.)return vec4(0.);
  vec4 h=vec4(0.);
  ${sections.map(({center,diagonal,cross,height,fraction})=>
    'h+='+height.toFixed(3)+'*lateralLobe(q-'+[center,diagonal,cross].map(vector).join(',')+','+fraction.toFixed(3)+');'
  ).join('\n  ')}
  return h*gain*(1.-smoothstep(1.6,5.,pixel));
}
`
