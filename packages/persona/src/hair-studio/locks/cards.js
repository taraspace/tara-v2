import {N,stride} from '../curves.js'
import {bakeAtlas,hybridCards} from './cards-atlas.js'

const {min,max,sqrt,abs}=Math
const last=N-1

// A low budget must leave enough rows to bend over the skull. Combine nearby
// locks using the hierarchy, with a hard boundary at the part, pin, braid lane
// and shoulder route. Keep a real lock as the binding for each merged strip.
function batches({groups,parent,seams},frames,limit,contourOnly){
  const {centers}=frames
  const available=[]
  for(let i=0;i<groups.length;i++)if(groups[i].length)available.push(i)
  if(available.length<=limit)return available.map(lock=>({lock,members:groups[lock]}))
  const dist=new Float64Array(groups.length).fill(Infinity)
  const owner=new Uint16Array(groups.length)
  const weights=groups.map(group=>sqrt(group.length))
  const result=[]
  while(result.length<limit){
    let best=-1,lock
    for(const i of available){
      const score=(dist[i]===Infinity?1e6:dist[i])*weights[i]
      if(score>best){best=score;lock=i}
    }
    if(best<0)break
    dist[lock]=-1
    owner[lock]=result.length
    for(const i of available){
      if(dist[i]<0||seams?.[i]!==seams?.[lock])continue
      let d=.00001
      for(let k=0;k<stride;k+=9){
        const p=lock*stride+k,q=i*stride+k
        for(let j=0;j<3;j++)d+=(centers[p+j]-centers[q+j])**2
      }
      if(parent&&parent[i]!==parent[lock])d*=2
      if(d<dist[i]){dist[i]=d;owner[i]=result.length}
    }
    result.push({lock,members:[]})
  }
  // When there is already a fitted opaque core, spend the available rows on
  // individual external wisps. Expanding them to cover their neighbors would
  // make these visible cards as wide as the entire underlying bundle.
  for(const i of available)if(dist[i]!==Infinity&&(!contourOnly||dist[i]<0))
    result[owner[i]].members.push(...groups[i])
  return result.sort((a,b)=>a.lock-b.lock)
}

// Project actual finished fibers onto the moving frame. The longitudinal
// residual handles cuts: a short fiber can finish before its lock's last row.
function project({out},frames,batch,hybrid){
  const {lock,members}=batch
  const {centers:c,normals:n,binormals:b,tangents:t}=frames
  const start=lock*stride
  const arc=new Float32Array(N),paths=new Float32Array(members.length*stride)
  const low=new Float32Array(2*N).fill(Infinity),high=new Float32Array(2*N).fill(-Infinity)
  for(let j=1;j<N;j++){
    const p=start+j*3
    arc[j]=arc[j-1]+max(1e-7,Math.hypot(c[p]-c[p-3],c[p+1]-c[p-2],c[p+2]-c[p-1]))
  }
  let head=0,tail=arc[last],k=0
  for(const i of members){
    for(let j=0;j<N;j++){
      const p=start+3*j,q=i*stride+3*j
      const x=out[q]-c[p],y=out[q+1]-c[p+1],z=out[q+2]-c[p+2]
      const a=paths[k++]=x*n[p]+y*n[p+1]+z*n[p+2]
      const d=paths[k++]=x*b[p]+y*b[p+1]+z*b[p+2]
      const s=paths[k++]=arc[j]+x*t[p]+y*t[p+1]+z*t[p+2]
      if(j===0)head=min(head,s)
      if(j===last)tail=max(tail,s)
      low[2*j]=min(low[2*j],a);high[2*j]=max(high[2*j],a)
      low[2*j+1]=min(low[2*j+1],d);high[2*j+1]=max(high[2*j+1],d)
    }
  }
  const length=tail-head,mid=new Float32Array(2*N),radius=new Float32Array(2*N)
  const u=new Float32Array(N),along=new Float32Array(N)
  const extents=[0,0]
  // A single stray hair should not drag a whole curtain of triangles
  // outside the dense body. Only trim truly isolated extrema, using the
  // measured 95th-percentile half-width, independently along both axes.
  if(hybrid&&frames.coreRadii&&members.length>=20){
    for(let h=0;h<2*N;h++){
      const limit=1.22*frames.coreRadii[lock*2*N+h]+.0009
      low[h]=max(low[h],-limit)
      high[h]=min(high[h],limit)
    }
  }
  for(let j=0;j<N;j++){
    const t=arc[j]/arc[last]
    along[j]=head*(1-t)**4+(tail-arc[last])*t**4
    u[j]=(arc[j]+along[j]-head)/length
    for(let h=2*j;h<2*j+2;h++){
      const l=j?h-2:h,r=j===last?h:h+2
      const lo=(low[l]+2*low[h]+low[r])*.25,hi=(high[l]+2*high[h]+high[r])*.25
      mid[h]=(lo+hi)*.5
      const span=max(hi-mid[h],.87*(high[h]-mid[h]),.87*(mid[h]-low[h]))
      // Leave a narrow transparent shoulder for the outer wisps instead
      // of fading the outermost measured strands right at the sheet edge.
      radius[h]=span+.00036+(hybrid?min(.0016,.105*span):0)
      extents[h%2]+=radius[h]
    }
  }
  u[0]=0;u[last]=1
  for(let p=0;p<paths.length;p+=stride){
    const begin=min(.999, max(0,(paths[p+2]-head)/length))
    const end=min(1,max(begin+.0005,(paths[p+stride-1]-head)/length))
    let v=begin-1e-5
    for(let j=0;j<N;j++){
      const a=p+j*3
      paths[a]=(paths[a]-mid[2*j])/radius[2*j]
      paths[a+1]=(paths[a+1]-mid[2*j+1])/radius[2*j+1]
      // Keep stations ordered even around sharp folds and don't project
      // across several turns of a ringlet.
      const lo=begin+(end-begin)*u[max(0,j-4)],hi=begin+(end-begin)*u[min(last,j+4)]
      v=paths[a+2]=min(end-(last-j)*1e-5,max(v+1e-5,
        min(hi,max(lo,(paths[a+2]-head)/length))))
    }
  }
  return {...batch,paths,u,mid,radius,along,length,extents,hybrid}
}

// Compare four orthographic cross-section silhouettes against measured
// fiber extents. Regularize toward an ellipse for sparse or one-sided
// samples. This score is independent of the current editor camera.
function profile(item,frames,allowance){
  const {members,extents,lock,radius,paths}=item
  const major=extents[0]>=extents[1]?0:1
  if(allowance<18||members.length<3)return [[major,2]]
  const curl=frames.kinds?.[lock]==='curl'||frames.kinds?.[lock]==='braid'
  const cost=30/min(allowance,60)
  const area=(extents[major]/N)**2
  const penalty=area*cost*(curl?.042:.092)*(item.hybrid?.75:1)
  let flat=0,arch=penalty,cross=penalty*2
  for(let j=1;j<N;j+=3){
    const width=radius[2*j+major],depth=radius[2*j+1-major]
    const p=lock*stride+3*j,c=frames.centers
    // A single 48 mm chord cuts almost 3 mm into a 100 mm scalp.
    // Prefer an intermediate rail for broad ribbons hugging the skull.
    if(width>.024&&c[p]**2+(c[p+1]-1.61)**2+(c[p+2]-.01)**2<.125**2&&!curl)
      return [[major,3]]
    for(const angle of [0,Math.PI*.25,Math.PI*.5,Math.PI*.75]){
      const dx=width*Math.cos(angle),dy=depth*Math.sin(angle)
      let lo=Infinity,hi=-Infinity
      for(let i=j*3;i<paths.length;i+=stride){
        const p=paths[i+major]*dx+paths[i+1-major]*dy
        lo=min(lo,p);hi=max(hi,p)
      }
      const x=abs(dx),y=abs(dy),target=.5*sqrt(x*x+y*y)+.25*(hi-lo)
      flat+=(target-x)**2/8
      arch+=(target-max(x,(x+1.18*y)*.5))**2/8
      cross+=(target-max(x,y))**2/8
    }
  }
  if(allowance>=26&&cross<min(flat,arch))return [[major,2],[1-major,2]]
  return [[major,arch<flat?3:2]]
}

// Fit the cross-section to the fibers. A rolling wave often slopes across
// the ribbon instead of sitting in the frame's median plane. A regularized
// line through the section captures this slope without chasing flyaways.
// Crossed sheets keep their perpendicular axes and meet inside the bundle.
function section(item,j,axis,crossed){
  const {paths,members}=item
  let sx=0,sy=0,xx=0,xy=0
  for(let i=j*3;i<paths.length;i+=stride){
    const x=max(-1,min(1,paths[i+axis]))
    const y=max(-1,min(1,paths[i+1-axis]))
    sx+=x;sy+=y;xx+=x*x;xy+=x*y
  }
  const n=members.length
  const slope=crossed?0:(xy-sx*sy/n)/(xx-sx*sx/n+.12*n)
  const tilt=max(-.55,min(.55,slope))
  return {tilt,bias:max(-.42,min(.42,.72*(sy-tilt*sx)/n))}
}

function fit(item,frames,axis,columns,crossed,widthScale){
  const {centers,normals,binormals,tangents}=frames
  const {mid,radius,along,lock,u}=item
  const xyz=new Float32Array(stride*columns)
  const offset=lock*stride
  // Orient the crown of the arch away from the skull, keeping the sign
  // fixed along the entire lock so the ribbon cannot turn inside out.
  const up=axis?normals:binormals
  const k=offset+9
  const sign=centers[k]*up[k]+(centers[k+1]-1.61)*up[k+1]+(centers[k+2]-.01)*up[k+2]<0?-1:1
  let a=0
  for(let j=0;j<N;j++){
    const h=j*2
    const surface=item.hybrid&&item.members.length>=4?section(item,j,axis,crossed):null
    for(let col=0;col<columns;col++){
      const across=(2*col/(columns-1)-1)*widthScale
      const arch=columns===3?sign*(col===1?.73:-.45):0
      const depth=surface?max(-.9,min(.9,arch*.84+surface.bias+across*surface.tilt)):arch
      const x=mid[h]+(axis?depth:across)*radius[h]
      const y=mid[h+1]+(axis?across:depth)*radius[h+1]
      for(let d=0;d<3;d++){
        const p=offset+3*j+d
        xyz[a++]=centers[p]+x*normals[p]+y*binormals[p]+along[j]*tangents[p]
      }
    }
  }
  // Outliers can pull one rail out of a smooth lock. Fair the transverse
  // offsets in 3D, keeping the actual centerline, endpoints and curl turns.
  const original=xyz.slice(),step=3*columns
  for(let j=1;j<last;j++){
    const p=offset+j*3,t=(u[j]-u[j-1])/(u[j+1]-u[j-1]||1)
    for(let col=0;col<columns;col++)for(let d=0;d<3;d++){
      const i=j*step+col*3+d
      const left=original[i-step]-centers[p+d-3]
      const right=original[i+step]-centers[p+d+3]
      const error=left+(right-left)*t-(original[i]-centers[p+d])
      xyz[i]+=.34*error
    }
  }
  // Compensate for chord interpolation inside the scalp between vertices.
  // Restrict to the first 12 cm around the crown, fade to zero at the roots
  // and use the rail spacing, rather than the whole width of an arch.
  for(let j=1;j<last;j++){
    const p=offset+3*j
    const x=centers[p],y=centers[p+1]-1.61,z=centers[p+2]-.01
    const r=Math.hypot(x,y,z)
    if(r>=.125||r<.07)continue
    const width=2*radius[j*2+axis]*widthScale/(columns-1)
    const rise=min(.0025,width*width/(8*r))*min(1,(.125-r)/.015,j*.5)/r
    for(let col=0;col<columns;col++){
      const k=j*step+col*3
      xyz[k]+=rise*x;xyz[k+1]+=rise*y;xyz[k+2]+=rise*z
    }
  }
  // Greedy subdivision in 3D measures the worst projected chord error
  // over all rail vertices, including the edges of a twisting lock.
  const splits=[]
  function refine(l,r,parentError=Infinity){
    if(r<=l+1)return
    let error=-1,at
    const row=columns*3
    for(let j=l+1;j<r;j++){
      const t=(u[j]-u[l])/(u[r]-u[l]||1)
      for(let col=0;col<row;col+=3){
        let e=0
        for(let d=col;d<col+3;d++){
          const delta=xyz[j*row+d]-xyz[l*row+d]*(1-t)-xyz[r*row+d]*t
          e+=delta*delta
        }
        // A straight rest shape still needs joints to bend during motion.
        // A 1 mm error at a six-station span reserves rails for these cases
        // without preempting larger bends on already curved locks.
        if(item.hybrid)e+=1e-6*(max(0,(j-l)*(r-j)-4)/5)**2
        if(e>error||e===error&&abs(t-.5)<abs((u[at]-u[l])/(u[r]-u[l]||1)-.5)){error=e;at=j}
      }
    }
    error=min(parentError,error)
    splits.push({at,error})
    refine(l,at,error);refine(at,r,error)
  }
  refine(0,last)
  splits.sort((a,b)=>b.error-a.error)
  return {item,columns,axis,xyz,splits,crossed,rows:[0,last]}
}

function mesh(items,frames,budget,maxCards,minRows,widthScale){
  const strips=[],candidates=[]
  let remaining=budget
  for(const item of items){
    const allowance=budget/items.length
    let shape=profile(item,frames,allowance)
    if(shape.reduce((v,s)=>v+s[1],0)*minRows>allowance)shape=[[shape[0][0],2]]
    if(shape.length===2&&strips.length+items.length-item.index>=maxCards)shape.pop()
    for(const [axis,columns] of shape){
      const strip=fit(item,frames,axis,columns,shape.length===2,widthScale)
      remaining-=minRows*columns
      strips.push(strip)
      const weight=sqrt(item.members.length)/columns
      for(const {at,error} of strip.splits){
        if(strip.rows.length<minRows)strip.rows.push(at)
        else candidates.push({strip,at,score:error*weight})
      }
    }
  }
  candidates.sort((a,b)=>b.score-a.score)
  for(const {strip,at,score} of candidates){
    if(remaining<2||score<1e-9)break
    if(remaining<strip.columns)continue
    strip.rows.push(at)
    remaining-=strip.columns
  }
  for(const strip of strips)strip.rows.sort((a,b)=>a-b)
  const positions=[],uv=[],lockIds=[],stations=[],indices=[],cards=[]
  function emit(){
    for(const {item,columns,axis,xyz,crossed,rows,tile} of strips){
      const {lock,u}=item
      const first=lockIds.length,indexStart=indices.length
      for(const j of rows){
        for(let col=0;col<columns;col++){
          const i=lockIds.length,k=(j*columns+col)*3
          positions.push(xyz[k],xyz[k+1],xyz[k+2])
          lockIds.push(lock)
          stations.push(j)
          uv.push((tile.x+tile.w*col/(columns-1))/tile.size,(tile.y+tile.h*u[j])/tile.size)
          if(j&&col)indices.push(i-columns-1,i-1,i-columns,i-columns,i-1,i)
        }
      }
      cards.push({lock,first,count:lockIds.length-first,indexStart,indexCount:indices.length-indexStart,
        columns,tile,axis,kind:crossed?'crossed':columns===3?'arched':'flat'})
    }
    return {positions:Float32Array.from(positions),uv:Float32Array.from(uv),indices:Uint32Array.from(indices),
      lockIds:Uint16Array.from(lockIds),stations:Float32Array.from(stations),cards}
  }
  return {strips,emit}
}

/**
 * Build static, deformable strips from the *finished* fitted and cut fibers.
 * options.vertexBudget is an upper bound (30,000 editor, 3,000/1,500 mobile).
 * options.size is atlas width and height in texels (default 1024).
 * options.hybrid attenuates the fringe where real detail hairs are drawn.
 * For a portable opaque core, use contourOnly to retain original narrow
 * groups, minRows to keep rail curvature and widthScale to tune the volume.
 * Vertices are consecutive by card, root to tip, then left to right.
 * stations are zero-based integer row IDs in the original 24-point frame.
 * UVs use WebGL bottom-left, +U across, +V root to tip in rest arc length.
 */
export function buildCards(input,clusters,frames,options={}){
  const {vertexBudget=30000,size=1024,minRows=2,widthScale=1,contourOnly=false}=options
  if(!Number.isInteger(vertexBudget)||vertexBudget<4)throw Error('Need at least four hair card vertices')
  if(!Number.isInteger(size)||size<8||size>4096)throw Error('Invalid hair atlas size')
  if(!Number.isInteger(minRows)||minRows<2||minRows>N||2*minRows>vertexBudget)throw Error('Invalid minimum card rows')
  if(!(widthScale>0&&widthScale<=3))throw Error('Invalid card width scale')
  const maxCards=Math.floor(size/6)**2
  const limit=min(maxCards,max(1,Math.floor(vertexBudget/max(12,2*(minRows+2)))))
  const groups=batches(clusters,frames,limit,contourOnly)
  const hybrid=hybridCards(input,options)
  const items=groups.map((batch,index)=>({...project(input,frames,batch,hybrid),index}))
  const {strips,emit}=mesh(items,frames,vertexBudget,maxCards,minRows,widthScale)
  const atlas=bakeAtlas(input,strips,size,options)
  return {...emit(),atlas}
}
