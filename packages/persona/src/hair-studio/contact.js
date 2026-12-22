// A signed narrow band in portrait space. Rasterize the outermost front
// and back of the dressed torso, including open knits and collar seams.
// The same bytes drive the CPU constraints and the follower shader.
const {min,max,floor,ceil,abs,sqrt}=Math
export const cell=.006,origin=[-.24,.96,-.222],size=[81,97,89]
const [W,H,D]=size,plane=W*H,unit=.0005
export function contactField(surfaces,inverse){
  const near=new Float32Array(plane).fill(Infinity),far=new Float32Array(plane).fill(-Infinity)
  for(const {positions:p,index,anchor} of surfaces){
    const v=new Float32Array(p.length),e=inverse?.elements
    for(let i=0;i<p.length;i+=3){
      const x=p[i],y=p[i+1],z=p[i+2]
      for(let d=0;d<3;d++)v[i+d]=((e?x*e[d]+y*e[d+4]+z*e[d+8]+e[12+d]:p[i+d])-origin[d])/cell
    }
    // Retain ridges narrower than a grid cell (knitted collars, seams).
    for(let i=0;i<v.length;i+=3){
      if(anchor&&anchor[i+1]>1.49)continue
      const x=Math.round(v[i]),y=Math.round(v[i+1]),k=x+y*W
      if(x<0||x>=W||y<0||y>=H)continue
      near[k]=min(near[k],v[i+2]);far[k]=max(far[k],v[i+2])
    }
    for(let i=0;i<index.length;i+=3){
      const a=3*index[i],b=3*index[i+1],c=3*index[i+2]
      if(anchor&&min(anchor[a+1],anchor[b+1],anchor[c+1])>1.49)continue
      const x=v[a],y=v[a+1],z=v[a+2]
      const j0=max(0,ceil(min(y,v[b+1],v[c+1]))),j1=min(H-1,floor(max(y,v[b+1],v[c+1])))
      if(j1<j0)continue
      const k0=max(0,ceil(min(x,v[b],v[c]))),k1=min(W-1,floor(max(x,v[b],v[c])))
      if(k1<k0)continue
      const dx=v[b]-x,dy=v[b+1]-y,ex=v[c]-x,ey=v[c+1]-y,det=dx*ey-ex*dy
      if(abs(det)<1e-10)continue
      for(let j=j0;j<=j1;j++)for(let k=k0;k<=k1;k++){
        const u=((k-x)*ey-(j-y)*ex)/det,t=(dx*(j-y)-dy*(k-x))/det
        if(u<0||t<0||u+t>1)continue
        const r=z+u*(v[b+2]-z)+t*(v[c+2]-z),id=j*W+k
        near[id]=min(near[id],r);far[id]=max(far[id],r)
      }
    }
  }
  // Start with exact signed distances along Z. Propagate both sides of
  // the interface along Y and X. Smooth the taxicab distance at corners.
  const raw=new Float32Array(plane*D),data=new Uint8Array(raw.length)
  for(let k=0,i=0;k<D;k++)for(let j=0;j<plane;j++,i++)
    raw[i]=max(-10,min(10,max(near[j]-k,k-far[j])))
  function extend(i,j){
    const d=raw[i],n=raw[j]
    raw[i]=d<0?max(d,min(-.5,n-1)):min(d,max(.5,n+1))
  }
  for(let k=0;k<D;k++){
    const start=k*plane,end=start+plane
    for(let i=start+W;i<end;i++)extend(i,i-W)
    for(let i=end-W-1;i>=start;i--)extend(i,i+W)
    for(let j=start;j<end;j+=W){
      for(let i=j+1;i<j+W;i++)extend(i,i-1)
      for(let i=j+W-2;i>=j;i--)extend(i,i+1)
    }
  }
  data.fill(248)
  for(let i=plane+W+1;i<raw.length-plane-W-1;i++){
    const d=(raw[i]*6+raw[i-1]+raw[i+1]+raw[i-W]+raw[i+W]+raw[i-plane]+raw[i+plane])/12
    data[i]=Math.round(128+d*cell/unit)
  }
  return fromContact(data)
}

export function fromContact(data){
  function gap(x,y,z){
    if(y>1.53)return .06
    const a=(x-origin[0])/cell,b=(y-origin[1])/cell,c=(z-origin[2])/cell
    if(a<1||a>=W-2||b<1||b>=H-2||c<1||c>=D-2)return .06
    const i=floor(a),j=floor(b),k=floor(c),u=a-i,v=b-j,w=c-k
    const l=i+j*W+k*plane,r=l+plane
    return unit*((1-w)*((1-v)*((1-u)*data[l]+u*data[l+1])+v*((1-u)*data[l+W]+u*data[l+W+1]))+
      w*((1-v)*((1-u)*data[r]+u*data[r+1])+v*((1-u)*data[r+W]+u*data[r+W+1]))-128)
  }
  function project(p,i,margin=.006,h=.004){
    let moved=false
    for(let pass=0;pass<4;pass++){
      const x=p[i],y=p[i+1],z=p[i+2],d=gap(x,y,z)
      if(d>=margin-.0001)break
      const dx=gap(x+h,y,z)-gap(x-h,y,z),dy=gap(x,y+h,z)-gap(x,y-h,z),dz=gap(x,y,z+h)-gap(x,y,z-h)
      const norm=sqrt(dx*dx+dy*dy+dz*dz)
      if(norm<1e-7){p[i+1]+=.012;moved=true;continue}
      const scale=min(.022,(margin-d)*min(1.4,2*h/norm))/norm
      p[i]+=dx*scale;p[i+1]+=dy*scale;p[i+2]+=dz*scale
      moved=true
    }
    return moved
  }
  return {data,gap,project}
}

export function garmentSurfaces(group){
  const layers=[]
  group?.traverseVisible(o=>{
    const g=o.geometry
    if(o.isMesh&&g?.index)layers.push({positions:g.attributes.position.array,index:g.index.array})
  })
  return layers
}
