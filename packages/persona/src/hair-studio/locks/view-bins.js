import {N} from '../curves.js'

// Subdivide each face of an octahedron, sharing all edges and corners.
// The integer coordinates are also the stable order of the Runtime bitsets.
export const resolution=4,blockSize=4,blocksPerFiber=Math.ceil((N-1)/blockSize)
const r=resolution,side=2*r+1
const index=new Int16Array(side**3).fill(-1)
const key=(x,y,z)=>((x+r)*side+y+r)*side+z+r
const directions=new Float32Array(3*(4*r*r+2))
for(let i=0,x=-r;x<=r;x++)for(let y=-r;y<=r;y++){
  const h=r-Math.abs(x)-Math.abs(y)
  if(h<0)continue
  for(const z of h?[-h,h]:[0]){
    index[key(x,y,z)]=i
    const length=Math.hypot(x,y,z)
    directions.set([x/length,y/length,z/length],3*i++)
  }
}

export function viewDirections(){return directions.slice()}

// Return the three enclosing lattice samples and their barycentric weights.
// Work on the L1 sphere so shared edges agree exactly across all eight faces.
export function viewWeights(x,y,z,ids,weights){
  const d=Math.abs(x)+Math.abs(y)+Math.abs(z)
  if(!(d>0&&Number.isFinite(d)))throw Error('Invalid hair view direction')
  const sx=x<0?-1:1,sy=y<0?-1:1,sz=z<0?-1:1
  const ax=r*Math.abs(x)/d,ay=r*Math.abs(y)/d
  let i=Math.floor(ax),j=Math.floor(ay)
  if(i+j>=r){if(i)i--;else j--}
  const a=ax-i,b=ay-j,k=r-i-j
  if(a+b>1&&k>1){
    ids[0]=index[key(sx*(i+1),sy*(j+1),sz*(k-2))]
    weights[0]=a+b-1;weights[1]=1-b;weights[2]=1-a
  }else{
    ids[0]=index[key(sx*i,sy*j,sz*k)]
    weights[0]=Math.max(0,1-a-b);weights[1]=a;weights[2]=b
  }
  ids[1]=index[key(sx*(i+1),sy*j,sz*(k-1))]
  ids[2]=index[key(sx*i,sy*(j+1),sz*(k-1))]
}

export function validExposure(data,count){
  return data?.resolution===resolution&&data.blockSize===blockSize&&data.blocksPerFiber===blocksPerFiber&&
    data.directions instanceof Float32Array&&data.directions.length===directions.length&&
    data.directions.every((v,i)=>v===directions[i])&&data.masks instanceof Uint32Array&&
    data.masks.length===directions.length/3*Math.ceil(count*blocksPerFiber/32)
}

export function fiberSeed(i){
  let k=Math.imul(i+1,0x9e3779b1)
  k=Math.imul(k^(k>>>16),0x85ebca77)
  return ((k^(k>>>13))>>>0)/4294967296
}

export function validBindings(data,n){
  const {path,tipLengths,layout}=data??{}
  const m=n*blocksPerFiber
  return path instanceof Float32Array&&path.length===8*N*Math.ceil(n/8)*4&&
    tipLengths instanceof Float32Array&&tipLengths.length===n&&
    ['risks','error','body','round'].every(key=>layout?.[key] instanceof Uint8Array&&layout[key].length===m)&&
    Number.isInteger(layout.capacity)&&layout.capacity>=2*m&&layout.capacity<=4*m
}
