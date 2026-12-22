// Runs in a dedicated worker in the editor and directly in Node for tests.
// Split GLB corners are welded by exact XYZ equality. Nearby vertices stay
// separate so the fitted surface preserves real gaps.
export function prepareSurface(input,weld=true,flip=false){
  const {positions:p,triangles:t}=input
  const n=p.length/3
  if(!weld&&!flip)return input
  const map=new Int32Array(n)
  let count=n,out=p
  if(weld){
    const bits=new Uint32Array(p.buffer,p.byteOffset,p.length)
    const size=2**Math.ceil(Math.log2(n*1.5)),table=new Uint32Array(size)
    out=new Float32Array(p.length);count=0
    for(let i=0,j=0;i<n;++i,j+=3){
      const x=p[j],y=p[j+1],z=p[j+2]
      let h=Math.imul(x?bits[j]:0,0x9e3779b1)^Math.imul(y?bits[j+1]:0,0x85ebca77)^Math.imul(z?bits[j+2]:0,0xc2b2ae3d)
      h=(h^(h>>>16))&(size-1)
      for(;;){
        const other=table[h]-1
        if(other<0){
          table[h]=i+1;map[i]=count
          out[3*count]=x;out[3*count+1]=y;out[3*count+2]=z;++count
          break
        }
        if(p[3*other]===x&&p[3*other+1]===y&&p[3*other+2]===z){map[i]=map[other];break}
        h=(h+1)&(size-1)
      }
    }
  }
  const indices=new Int32Array(t.length)
  let k=0
  for(let i=0;i<t.length;i+=3){
    const a=weld?map[t[i]]:t[i],b=weld?map[t[i+1]]:t[i+1],c=weld?map[t[i+2]]:t[i+2]
    if(a===b||b===c||a===c)continue
    indices[k++]=a;indices[k++]=flip?c:b;indices[k++]=flip?b:c
  }
  if(count<3||!k)throw Error('The custom mesh has no usable triangles.')
  return {positions:out.subarray(0,count*3),triangles:indices.subarray(0,k)}
}
export async function instantiateCustom({model,masks}){
  const {scanFitter}=await import('./scan-fit.js')
  return scanFitter(model,masks)
}
