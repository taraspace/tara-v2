import {mapSize} from './face-map.js'
import {random} from '../portrait/surface.js'

// A solid, repeating material sampled in bind space. Store z slices with
// a one-pixel gutter in the existing dermis array. The UV baker and live
// view share the same filter and need no additional texture unit.
const tiles=8,pitch=mapSize/tiles,n=pitch-2
let tile
export function bodyPatchMap(){
  if(tile)return tile
  const rng=random(152023)
  const bytes=new Uint8Array(mapSize*mapSize*4)
  const voxels=n*n*n
  // Filter three independent random fields with a separable cubic
  // B-spline kernel. Wrap in all axes, including between z slices.
  let a=new Float32Array(voxels),b=new Float32Array(voxels)
  for(let channel=0;channel<3;channel++){
    for(let i=0;i<voxels;i++)a[i]=rng()-.5
    for(const stride of [1,n,n*n]){
      for(let i=0;i<voxels;i++){
        const k=Math.floor(i/stride)%n
        const lo=k?i-stride:i+(n-1)*stride,hi=k<n-1?i+stride:i-(n-1)*stride
        b[i]=(a[lo]+4*a[i]+a[hi])/6
      }
      const c=b;b=a;a=c
    }
    for(let z=0;z<n;z++)for(let j=0;j<pitch;j++)for(let i=0;i<pitch;i++){
      const k=(z%tiles)*pitch+i+(Math.floor(z/tiles)*pitch+j)*mapSize
      const x=(i+n-1)%n,y=(j+n-1)%n
      bytes[4*k+channel]=Math.round(128+125*Math.tanh(a[(z*n+y)*n+x]*3.6))
    }
  }
  tile=bytes
  return tile
}

export const bodyPatchGLSL=`
uniform vec4 skinPatches;
vec3 patchSlice(vec2 xy,float z){
  vec2 tile=vec2(mod(z,${tiles}.),floor(z/${tiles}.));
  vec2 uv=(tile*${pitch}.+1.5+xy)/${mapSize}.;
  return textureLod(dermis,vec3(uv,2.),0.).rgb;
}
vec3 patchVolume(vec3 p){
  vec3 coord=mod(p,${n}.);
  float z=floor(coord.z);
  vec3 v=mix(patchSlice(coord.xy,z),patchSlice(coord.xy,mod(z+1.,${n}.)),fract(coord.z));
  return (v-128./255.)*6.6;
}
vec3 bodyVariation(vec3 p){
  // Avoid facial and neck skin. Keep the pattern on the same tissue
  // as it bends, irrespective of projection, seams or library tile size.
  float weight=1.-smoothstep(1.285,1.425,p.y);
  if(max(skinPatches.x,skinPatches.y)<=0.)return vec3(1.);
  vec3 q=p*skinPatches.z+vec3(.764,1.327,1.891)*skinPatches.w;
  float px=max(length(dFdx(q)),length(dFdy(q)));
  if(weight<=0.)return vec3(1.);
  // Rotate and decorrelate each octave. Fade it as its spacing drops
  // below a pixel, without lowering the contrast of larger patches.
  vec3 broad=patchVolume(q)*(.66*(1.-smoothstep(.45,1.6,px)));
  vec3 mid=patchVolume(2.61*q.zxy+16.77)*(.62*(1.-smoothstep(.17,.61,px)));
  vec3 fine=patchVolume(5.93*q.yzx+8.19)*(.44*(1.-smoothstep(.076,.27,px)));
  vec3 field=broad+mid.gbr+fine.brg;
  float pigment=clamp(field.r+.18*(field.b*field.b-.75),-2.8,2.8)*skinPatches.x;
  float flush=clamp(field.g+.22*field.g*field.b,-2.8,2.8)*skinPatches.y;
  return exp(-weight*(pigment*vec3(.082,.105,.124)+flush*vec3(-.018,.049,.033)));
}
`
