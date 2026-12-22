import {DataTexture,FloatType,Matrix4,NearestFilter,RGBAFormat,Vector4} from 'three'

// The head is nearly convex in projection, even at a steep pitch. Keep
// both horizontal and vertical spans to capture the jaw, nose and crown.
// Each texel holds left, right, bottom and top in units of the sample grid.
const samples=1024,last=samples-1

// Build once from the closed skull, before the throat socket is cut.
// Every undirected edge has two incident triangles. A change in projected
// winding across an edge makes it a candidate for the visible outline.
function adjacency(index,n){
  const links=new Map(),edges=new Uint32Array(index.length*2)
  let size=0
  for(let t=0;t<index.length;t+=3){
    for(let i=0;i<3;i++){
      const a=index[t+i],b=index[t+(i+1)%3]
      const id=Math.min(a,b)*n+Math.max(a,b)
      const k=links.get(id)
      if(k===undefined){
        links.set(id,size)
        edges[size++]=a
        edges[size++]=b
        edges[size++]=t/3
        edges[size++]=index.length/3
      }else edges[k+3]=t/3
    }
  }
  return edges
}

// Sweep one edge in grid coordinates. Only extrema survive when the nose,
// brow, lips or jaw project over another part of the head.
function sweep(data,a,b,c,d,offset){
  if(a===c)return
  const step=(d-b)/(c-a)
  const first=Math.ceil(Math.min(a,c)),end=Math.floor(Math.max(a,c))
  let value=b+(first-a)*step
  for(let i=first;i<=end;i++,value+=step){
    const k=4*i+offset
    if(value<data[k])data[k]=value
    if(value>data[k+1])data[k+1]=value
  }
}

export function headEnvelope(geometry){
  const position=geometry.attributes.position,index=geometry.index.array,n=position.count
  const edges=adjacency(index,n),front=new Uint8Array(index.length/3+1)
  const x=new Float32Array(n),y=new Float32Array(n)
  const data=new Float32Array(samples*4)
  const texture=new DataTexture(data,samples,1,RGBAFormat,FloatType)
  texture.magFilter=texture.minFilter=NearestFilter
  texture.generateMipmaps=false
  const rect=new Vector4(),matrix=new Matrix4(),previous=new Matrix4()
  const uniforms={headSpans:{value:texture},headRect:{value:rect},headOutlineValid:{value:false}}
  let version
  function project(e){
    let left=Infinity,bottom=Infinity,right=-Infinity,top=-Infinity
    const p=position.array
    for(let i=0,k=0;i<n;i++,k+=3){
      const u=p[k],v=p[k+1],w=p[k+2]
      const depth=e[3]*u+e[7]*v+e[11]*w+e[15]
      if(!(depth>1e-6))return false
      x[i]=(e[0]*u+e[4]*v+e[8]*w+e[12])/depth
      y[i]=(e[1]*u+e[5]*v+e[9]*w+e[13])/depth
      // Use the stored values, including their rounding, so the first and
      // last samples cross the extrema exactly.
      left=Math.min(left,x[i]);right=Math.max(right,x[i])
      bottom=Math.min(bottom,y[i]);top=Math.max(top,y[i])
    }
    if(!(right>left&&top>bottom))return false
    rect.set(left,bottom,last/(right-left),last/(top-bottom))
    for(let i=0;i<n;i++){
      x[i]=(x[i]-left)*rect.z
      y[i]=(y[i]-bottom)*rect.w
    }
    for(let i=0;i<data.length;i+=4){
      data[i]=data[i+2]=last
      data[i+1]=data[i+3]=0
    }
    for(let i=0,t=0;i<index.length;i+=3,t++){
      const a=index[i],b=index[i+1],c=index[i+2]
      front[t]=+((x[b]-x[a])*(y[c]-y[a])>(y[b]-y[a])*(x[c]-x[a]))
    }
    for(let i=0;i<edges.length;i+=4){
      if(front[edges[i+2]]===front[edges[i+3]])continue
      const a=edges[i],b=edges[i+1]
      sweep(data,y[a],x[a],y[b],x[b],0)
      sweep(data,x[a],y[a],x[b],y[b],2)
    }
    texture.needsUpdate=true
    return true
  }
  function update(shell,camera){
    matrix.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse).multiply(shell.matrixWorld)
    if(version===position.version&&matrix.equals(previous))return
    version=position.version
    previous.copy(matrix)
    uniforms.headOutlineValid.value=project(matrix.elements)
  }
  return {uniforms,update,dispose:()=>texture.dispose()}
}

export const headEnvelopeGLSL=`
uniform sampler2D headSpans;
uniform vec4 headRect;
uniform bool headOutlineValid;
varying vec4 headClip;
vec4 headSpan(float t){
  float q=clamp(t,0.,${last}.);
  int i=min(${last-1},int(q));
  return mix(texelFetch(headSpans,ivec2(i,0),0),texelFetch(headSpans,ivec2(i+1,0),0),q-float(i));
}
float headOutline(float stroke,float weight){
  if(!headOutlineValid)return 0.;
  vec2 p=(headClip.xy/headClip.w-headRect.xy)*headRect.zw;
  vec2 lr=headSpan(p.y).rg,bt=headSpan(p.x).ba;
  vec2 px=max(fwidth(p),vec2(1.e-6));
  vec2 span=min(p-vec2(lr.x,bt.x),vec2(lr.y,bt.y)-p);
  // At diagonal edges an axis-aligned span overestimates distance by up
  // to sqrt(2). Derivatives convert the projected span to normal distance.
  vec2 dx=dFdx(span),dy=dFdy(span);
  vec2 tilt=sqrt(dx*dx+dy*dy);
  vec2 along=span/clamp(tilt,px,1.414214*px);
  float dist=min(along.x,along.y);
  float width=clamp(weight*${last}./px.y,.84,3.25)*stroke;
  return 1.-smoothstep(width-.6,width+.6,dist);
}
`
