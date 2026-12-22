import {smooth} from '../math/mesh.js'

export const earColliders=[[-.079,1.588,.002,.016,.035,.022],[.079,1.588,.002,.016,.035,.022]]

// Outside radius of the fitted skin in portrait coordinates. A small polar
// texture lets every follower check the skin after its guide displacement.
// Rasterize triangles, not just the roots, to cover the sparse crown.
const w=160,h=96,turn=2*Math.PI
export const scalpOrigin=[0,1.61,.01]
const unit=.2/255
export function scalpField(body,head){
  const p=head?.anchor??body.anchor,t=body.triangles
  const coordinates=new Float32Array(Math.min(p.length,24049*3))
  for(let i=0;i<coordinates.length;i+=3){
    const x=p[i],y=p[i+1]-scalpOrigin[1],z=p[i+2]-scalpOrigin[2]
    coordinates[i]=w*(.5+Math.atan2(x,z)/turn)-.5
    coordinates[i+1]=h*(.5+Math.atan2(y,Math.hypot(x,z))/Math.PI)-.5
    coordinates[i+2]=Math.hypot(x,y,z)
  }
  const data=new Uint8Array(w*h),v=coordinates
  for(let i=0;i<t.length;i+=3){
    const a=t[i]*3,b=t[i+1]*3,c=t[i+2]*3
    if(Math.max(a,b,c)>=v.length||Math.max(p[a+1],p[b+1],p[c+1])<1.47)continue
    const x=v[a],y=v[a+1],dy=v[b+1]-y,ey=v[c+1]-y
    let dx=v[b]-x,ex=v[c]-x
    dx-=Math.round(dx/w)*w;ex-=Math.round(ex/w)*w
    const det=dx*ey-ex*dy
    if(Math.abs(det)<1e-8)continue
    for(let j=Math.max(0,Math.ceil(y+Math.min(0,dy,ey)));j<=Math.min(h-1,y+Math.max(0,dy,ey));j++){
      for(let k=Math.ceil(x+Math.min(0,dx,ex));k<=x+Math.max(0,dx,ex);k++){
        const u=((k-x)*ey-(j-y)*ex)/det,q=(dx*(j-y)-dy*(k-x))/det
        if(u<0||q<0||u+q>1)continue
        const r=(1-u-q)*v[a+2]+u*v[b+2]+q*v[c+2]
        const id=j*w+(k+w)%w
        data[id]=Math.max(data[id],Math.min(255,Math.ceil(r/unit)))
      }
    }
  }
  // Cap the pole where longitude is undefined. Leave the neck opening
  // alone, as the moving neck and shoulder contacts handle it.
  let crown=0
  for(let i=0;i<v.length;i+=3)crown=Math.max(crown,p[i+1]-scalpOrigin[1])
  const cap=Math.min(255,Math.ceil(crown/unit))
  for(let j=h-1;j>=h-5;j--)for(let i=j*w;i<(j+1)*w;i++)if(!data[i])data[i]=cap
  // Bridge narrow concavities around the ear rim. An edge between two
  // clear vertices can otherwise pass through the intervening ridge.
  const samples=data.slice()
  for(let j=1;j<h-1;j++)for(let i=0;i<w;i++){
    const k=j*w+i
    if(!samples[k])continue
    const azimuth=Math.abs(turn*((i+.5)/w-.5))
    const rim=Math.hypot((azimuth-Math.PI*.5)/.43,((j+.5)/h-.47)*5.5)
    const extra=Math.round(5*Math.max(0,1-rim*rim)**2)
    const spread=rim<1?3:1
    for(let dy=-spread;dy<=spread;dy++)for(let dx=-spread;dx<=spread;dx++){
      const near=samples[(j+dy)*w+(i+w+dx)%w]
      const falloff=Math.max(Math.abs(dx),Math.abs(dy))
      if(near>data[k]+falloff)data[k]=near-falloff
    }
    data[k]=Math.min(255,data[k]+extra)
  }
  return fromScalp(data)
}

// Below the jaw a grazing ray can hit the shoulder instead of the neck.
// Sample no lower than the last continuous ring of skull (about 52° down)
// and use its horizontal extent. Fade the correction over the last 14 mm
// where the dressed body field takes over. Keep the face radial.
const neckLatitude=-.91,neckCos=Math.cos(neckLatitude)

export function fromScalp(data){
  if(data.length!==w*h)throw Error('Invalid fitted scalp dimensions')
  function project(points,k,margin=.002){
    const x=points[k],y=points[k+1]-scalpOrigin[1],z=points[k+2]-scalpOrigin[2]
    const r2=x*x+y*y+z*z
    if(y<-.135||r2>.04||r2<1e-12)return
    const horizontal=Math.hypot(x,z)
    const neck=y<-.041&&horizontal>.0001
      ? smooth(.041,.067,-y)*(1-smooth(.3,.7,z/horizontal)*smooth(-.114,-.084,y))
      : 0
    const latitude=Math.atan2(y,horizontal)
    const angle=latitude+neck*Math.max(0,neckLatitude-latitude)
    // Match the shader's pole convention when float32 rounds the origin.
    const u=w*(.5+Math.atan2(x,z+1e-7)/turn)-.5
    const q=Math.min(h-1,Math.max(0,h*(.5+angle/Math.PI)-.5))
    const a=(Math.floor(u)+w)%w,b=(a+1)%w,m=Math.floor(q)*w,n=Math.min(m+w,(h-1)*w)
    const s=u-Math.floor(u),f=q-Math.floor(q)
    const skin=((data[m+a]*(1-s)+data[m+b]*s)*(1-f)+(data[n+a]*(1-s)+data[n+b]*s)*f)*unit
    const radius=skin+margin
    if(!neck&&r2>=radius*radius)return
    const len=Math.sqrt(r2)
    const radial=(1-neck)*Math.max(0,radius/len-1)
    const side=neck?smooth(-.135,-.121,y)*Math.max(0,(skin*Math.max(neckCos,horizontal/len)+margin)/horizontal-1):0
    if(!radial&&!side)return
    const scale=1+radial+neck*side
    points[k]=x*scale;points[k+1]=y*(1+radial)+scalpOrigin[1];points[k+2]=z*scale+scalpOrigin[2]
  }
  return {data,w,h,project}
}

// Strands, lock cards and the game player use the same single texture query
// as the CPU. Replace only the outward push, preserving cuff compression.
export const scalpProjectionGLSL=`
vec3 projectScalp(vec3 p,vec3 r,float len,float margin){
  float horizontal=length(r.xz);
  float neck=0.;
  if(r.y<-.041&&horizontal>.0001){
    float face=smoothstep(.3,.7,r.z/horizontal)*smoothstep(-.114,-.084,r.y);
    neck=smoothstep(.041,.067,-r.y)*(1.-face);
  }
  float latitude=atan(r.y,horizontal);
  float angle=mix(latitude,max(latitude,${neckLatitude}),neck);
  vec2 uv=vec2(.5+atan(r.x,r.z+.0000001)/6.2831853,.5+angle/3.14159265);
  float skin=.2*textureLod(skinRadius,uv,0.).r;
  vec3 fitted=fitToScalp(p,r,len,skin+margin);
  if(neck==0.)return fitted;
  float radial=max(0.,(skin+margin)/len-1.);
  float radius=skin*max(${neckCos},horizontal/len)+margin;
  float side=smoothstep(-.135,-.121,r.y)*max(0.,radius/horizontal-1.);
  return fitted+neck*(vec3(r.x,0.,r.z)*side-r*radial);
}
`
