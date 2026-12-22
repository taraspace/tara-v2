import {Matrix4,Vector4,MathUtils} from 'three'

const capacity=64,gridSize=32,padding=.0002
const states=new WeakMap()

// Segment coordinates and width use fractions of viewport height. Both
// projected vertices and gl_FragCoord use the lower left as their origin.
export const pullContourGLSL=/* glsl */`
uniform vec4 g_pullEdges[${capacity}],g_pullRect,g_pullViewport;
uniform int g_pullCount;
uniform float g_pullFade;
float stockingEdge(float face,float gap){
  if(g_pullCount==0||g_pullFade<=0.)return 0.;
  vec2 p=(gl_FragCoord.xy-g_pullViewport.xy)/max(1.,g_pullViewport.w);
  float width=max(.0001,g_pearlPullEdgeWidth);
  if(any(lessThan(p,g_pullRect.xy-width))||any(greaterThan(p,g_pullRect.zw+width)))return 0.;
  float nearest=width*width;
  for(int i=0;i<${capacity};i++){
    if(i>=g_pullCount)break;
    vec4 ends=g_pullEdges[i];
    vec2 d=ends.zw-ends.xy,v=p-ends.xy;
    v-=d*clamp(dot(v,d)/max(dot(d,d),1.e-10),0.,1.);
    nearest=min(nearest,dot(v,v));
  }
  return (1.-smoothstep(0.,width,sqrt(nearest)))*g_pullFade;
}
`

// The fitted shell already knows the physical stitch at each UV seam.
// Only build adjacency on the affected patch, using rest indices so a
// changing opening can remove faces without rebuilding the entire graph.
function configure(shell,active){
  const {restFaces,baseVertex,count}=shell
  const vertices=[],edges=[],faces=[],points=new Map(),lookup=new Map()
  function point(id){
    let p=points.get(id)
    if(!p){
      p={k:id*3,x:0,y:0,z:0,degree:0,first:null,second:null}
      points.set(id,p)
      vertices.push(p)
    }
    return p
  }
  function connect(i,j,face){
    if(i===j||!(active[i]||active[j]))return
    if(i>j){const swap=i;i=j;j=swap}
    const key=i*count+j
    const found=lookup.get(key)
    if(found)found.other=face
    else{
      const edge={a:point(i),b:point(j),face,other:null}
      lookup.set(key,edge)
      edges.push(edge)
    }
  }
  for(let k=0;k<restFaces.length;k+=3){
    const a=baseVertex[restFaces[k]],b=baseVertex[restFaces[k+1]],c=baseVertex[restFaces[k+2]]
    if(!(active[a]||active[b]||active[c]))continue
    const f={k,a:point(a),b:point(b),c:point(c),inv:0,front:false,removed:false,x0:0,y0:0,x1:0,y1:0}
    faces.push(f)
    connect(a,b,f);connect(b,c,f);connect(c,a,f)
  }
  return {vertices,edges,faces}
}

const gridIndex=x=>Math.max(0,Math.min(gridSize-1,Math.floor(x)))
function project(state,shell,camera){
  const {vertices,faces}=state.patch,{grid}=state
  const p=shell.attrs.position,indices=shell.geometry.index.array
  const m=state.modelView.elements,s=state.clip.elements
  for(const v of vertices){
    const k=v.k,x=p[k],y=p[k+1],z=p[k+2]
    const w=s[3]*x+s[7]*y+s[11]*z+s[15]
    v.x=.5+.5*(s[0]*x+s[4]*y+s[8]*z+s[12])/w
    v.y=.5+.5*(s[1]*x+s[5]*y+s[9]*z+s[13])/w
    v.z=-(m[2]*x+m[6]*y+m[10]*z+m[14])
  }
  for(const cell of grid)cell.length=0
  let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity
  for(const f of faces){
    const {a,b,c,k}=f
    f.removed=indices[k]===indices[k+1]||indices[k]===indices[k+2]||indices[k+1]===indices[k+2]
    const area=(b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x)
    f.front=area>=0
    f.inv=0
    if(f.removed||Math.min(a.z,b.z,c.z)<=camera.near||Math.abs(area)<1e-12)continue
    f.inv=1/area
    f.x0=Math.min(a.x,b.x,c.x)-padding;f.x1=Math.max(a.x,b.x,c.x)+padding
    f.y0=Math.min(a.y,b.y,c.y)-padding;f.y1=Math.max(a.y,b.y,c.y)+padding
    minX=Math.min(minX,f.x0);maxX=Math.max(maxX,f.x1)
    minY=Math.min(minY,f.y0);maxY=Math.max(maxY,f.y1)
  }
  if(minX===Infinity)return false
  const sx=gridSize/Math.max(1e-6,maxX-minX),sy=gridSize/Math.max(1e-6,maxY-minY)
  state.minX=minX;state.minY=minY;state.sx=sx;state.sy=sy
  for(const f of faces)if(f.inv){
    const x0=gridIndex((f.x0-minX)*sx),x1=gridIndex((f.x1-minX)*sx)
    const y0=gridIndex((f.y0-minY)*sy),y1=gridIndex((f.y1-minY)*sy)
    for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++)grid[y*gridSize+x].push(f)
  }
  return true
}

// A contour is hidden if a nearer triangle covers its midpoint, or if
// fabric covers both sides of the edge (an internal fold). Test the two
// offset points with the same barycentric derivatives.
function hidden(state,u,v,ortho){
  const z=(u.z+v.z)*.5,t=ortho?.5:v.z/(u.z+v.z)
  const dx=v.x-u.x,dy=v.y-u.y,x=u.x+dx*t,y=u.y+dy*t
  const len=Math.sqrt(dx*dx+dy*dy)
  if(len<1e-10)return true
  const ox=-dy*.0001/len,oy=dx*.0001/len
  let left=false,right=false
  const col=gridIndex((x-state.minX)*state.sx),row=gridIndex((y-state.minY)*state.sy)
  for(const f of state.grid[row*gridSize+col]){
    if(x<f.x0||x>f.x1||y<f.y0||y>f.y1)continue
    const {a,b,c,inv}=f
    const wb=((x-a.x)*(c.y-a.y)-(y-a.y)*(c.x-a.x))*inv
    const wc=((b.x-a.x)*(y-a.y)-(b.y-a.y)*(x-a.x))*inv
    const wa=1-wb-wc
    const db=(ox*(c.y-a.y)-oy*(c.x-a.x))*inv
    const dc=((b.x-a.x)*oy-(b.y-a.y)*ox)*inv
    left||=wa-db-dc>=0&&wb+db>=0&&wc+dc>=0
    right||=wa+db+dc>=0&&wb-db>=0&&wc-dc>=0
    if(left&&right)return true
    if(wa<0||wb<0||wc<0)continue
    const depth=ortho?wa*a.z+wb*b.z+wc*c.z:1/(wa/a.z+wb/b.z+wc/c.z)
    if(depth<z-.001)return true
  }
  return false
}

function join(p,s){
  if(p.degree++===0)p.first=s
  else p.second=s
}
function deviation(p,a,b){
  const x=p.x-a.x,y=p.y-a.y,dx=b.x-a.x,dy=b.y-a.y
  const t=MathUtils.clamp((dx*x+dy*y)/Math.max(1e-12,dx*dx+dy*dy),0,1)
  return (x-t*dx)**2+(y-t*dy)**2
}
function simplify(vertices,segments,tolerance){
  for(let pass=0;pass<16;pass++){
    for(const p of vertices)p.degree=0
    for(const s of segments){join(s.a,s);join(s.b,s)}
    let changed=false
    for(const p of vertices){
      if(p.degree!==2)continue
      const i=p.first,j=p.second
      if(!i.a||!j.a||i.a!==p&&i.b!==p||j.a!==p&&j.b!==p)continue
      const a=i.a===p?i.b:i.a,b=j.a===p?j.b:j.a
      if(a===b||deviation(p,a,b)>tolerance*tolerance)continue
      i.a=a;i.b=b;j.a=null
      changed=true
    }
    if(!changed)break
    let n=0
    for(const s of segments)if(s.a)segments[n++]=s
    segments.length=n
  }
}
const length2=s=>(s.a.x-s.b.x)**2+(s.a.y-s.b.y)**2
function outline(state,shell,camera){
  const {vertices,edges}=state.patch
  const {segments,packed,rect,viewport}=state
  segments.length=0
  rect.set(0,0,0,0)
  if(!project(state,shell,camera))return
  for(const {a,b,face,other} of edges){
    const front=face.removed?false:face.front
    const opposite=other&&!other.removed?other.front:false
    if(front===opposite)continue
    if(Math.min(a.z,b.z)<=camera.near||hidden(state,a,b,camera.isOrthographicCamera))continue
    segments.push({a,b})
  }
  if(!segments.length)return
  // After visibility testing, use viewport-height units for all distances.
  const aspect=viewport.z/Math.max(1,viewport.w)
  for(const p of vertices)p.x*=aspect
  let tolerance=.0007
  do{
    simplify(vertices,segments,tolerance)
    tolerance*=2
  }while(segments.length>capacity&&tolerance<.025)
  if(segments.length>capacity){
    segments.sort((a,b)=>length2(b)-length2(a))
    segments.length=capacity
  }
  rect.set(Infinity,Infinity,-Infinity,-Infinity)
  let k=0
  for(const {a,b} of segments){
    packed[k++]=a.x;packed[k++]=a.y;packed[k++]=b.x;packed[k++]=b.y
    rect.x=Math.min(rect.x,a.x,b.x);rect.y=Math.min(rect.y,a.y,b.y)
    rect.z=Math.max(rect.z,a.x,b.x);rect.w=Math.max(rect.w,a.y,b.y)
  }
}

function updateOutline(mesh,state,renderer,camera){
  const {shell,viewport,projection,modelView}=state
  const view=state.view.multiplyMatrices(camera.matrixWorldInverse,mesh.matrixWorld)
  renderer.getCurrentViewport(state.current)
  // Each material group and back/front pass sees the same projection.
  // A pinned, motionless patch also reuses the contour across frames.
  if(state.camera===camera&&viewport.equals(state.current)&&modelView.equals(view)
     &&projection.equals(camera.projectionMatrix)&&!state.dirty)return
  state.dirty=false
  state.camera=camera
  viewport.copy(state.current)
  modelView.copy(view)
  projection.copy(camera.projectionMatrix)
  state.clip.multiplyMatrices(projection,modelView)
  outline(state,shell,camera)
  for(const u of state.slots){
    u.g_pullViewport.value.copy(viewport)
    u.g_pullRect.value.copy(state.rect)
    u.g_pullCount.value=state.segments.length
    u.g_pullFade.value=state.fade
    if(state.segments.length)u.g_pullEdges.value.set(state.packed)
  }
}

function activate(mesh,shell,garmentUniforms){
  const state={
    shell,before:mesh.onBeforeRender,slots:mesh.material.map(garmentUniforms),
    grid:Array.from({length:gridSize**2},()=>[]),segments:[],packed:new Float32Array(4*capacity),
    current:new Vector4(),viewport:new Vector4(),rect:new Vector4(),view:new Matrix4(),
    modelView:new Matrix4(),projection:new Matrix4(),clip:new Matrix4(),
    active:new Uint8Array(shell.count),next:new Uint8Array(shell.count)
  }
  mesh.onBeforeRender=function(renderer,scene,camera,geometry,material,group){
    state.before.call(this,renderer,scene,camera,geometry,material,group)
    updateOutline(this,state,renderer,camera)
  }
  states.set(mesh,state)
  return state
}

export function bindPullContour(mesh,shell,handles,garmentUniforms){
  let state=states.get(mesh),distance=0
  for(const h of handles)distance=Math.max(distance,h.lift)
  if(distance<.0002){
    if(state){
      for(const u of state.slots)u.g_pullCount.value=u.g_pullFade.value=0
      mesh.onBeforeRender=state.before
      states.delete(mesh)
    }
    return
  }
  state??=activate(mesh,shell,garmentUniforms)
  const {next,active}=state
  next.fill(0)
  let classic=false
  for(const h of handles){
    if(h.lift<.0002)continue
    if(!h.grip){classic=true;continue}
    const {ids,weights}=h.grip
    for(const i of ids)if(weights[i]>.002)next[i]=1
  }
  // Older pulls have no stored weight field. Their measured lift gives
  // the affected stitches without a second copy of the grab falloff.
  if(classic){
    const {lift}=shell.attrs
    for(let i=0;i<next.length;i++)if(lift[i]>.002*distance)next[i]=1
  }
  let changed=!state.patch
  for(let i=0;!changed&&i<next.length;i++)changed=next[i]!==active[i]
  if(changed){
    state.patch=configure(shell,next)
    active.set(next)
  }
  state.fade=MathUtils.smoothstep(distance,0,.015)
  state.dirty=true
}
