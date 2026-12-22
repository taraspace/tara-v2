import {N,stride} from '../curves.js'

const {min,max,round,sqrt,floor,ceil}=Math
const clamp=x=>x<0?0:x>1?1:x
export const hybridCards=(input,options)=>options.hybrid??((options.vertexBudget??30000)>3000&&input.ids.length>512)
function hash(v){
  v=Math.imul(v^(v>>>16),0x7feb352d)
  v=Math.imul(v^(v>>>15),0x846ca68b)
  return ((v^(v>>>16))>>>0)/4294967296
}

// A tile keeps one replicated texel of gutter in its coarsest mip.
// Align the cells to that mip's lattice before generating any UVs.
function layout(strips,size,hybrid){
  const n=strips.length
  let cost=Infinity,cols,rows
  for(let x=1;x<=min(n,floor(size/6));x++){
    const y=ceil(n/x)
    if(y>floor(size/6))continue
    const penalty=(x*y-n)/n+.25*Math.abs(Math.log(x/(y*(hybrid?1.6:4.5))))
    if(penalty<cost){cost=penalty;cols=x;rows=y}
  }
  let pad=1
  while(pad<8&&size%(2*pad)===0&&size>=max(cols,rows)*12*pad)pad*=2
  const w=floor(size/(cols*pad))*pad,h=floor(size/(rows*pad))*pad
  strips.forEach((s,i)=>{
    s.tile={size,x:(i%cols)*w+pad,y:floor(i/cols)*h+pad,w:w-2*pad,h:h-2*pad}
  })
  return pad
}

function layer(size){
  return {size,coverage:new Uint8Array(size*size*4),flow:new Uint8Array(size*size*4)}
}

function accumulate(a,k,m,seed,variation,c,s,depth){
  a[k]+=m
  a[k+1]+=m*seed
  a[k+2]+=m*variation
  a[k+3]+=m*c
  a[k+4]+=m*s
  a[k+5]+=m*depth
}

// Reproject each finished knot against the rails actually retained after
// simplification. Two fibers cut at different lengths do not share the
// same station at the same V. Projecting them by station alone can stretch
// one across the gap of a lock that fans out or narrows toward its end.
// Reuse one pair of floats per knot for all the fibers in this strip.
function projectRails({item,xyz,columns,rows,axis},out,id,p,result){
  const {u,paths,radius}=item
  const step=3*columns
  let row=1
  for(let j=0;j<N;j++){
    const k=p+3*j,v=paths[k+2]
    while(row<rows.length-1&&v>u[rows[row]])row++
    const a=rows[row-1],b=rows[row]
    const t=clamp((v-u[a])/(u[b]-u[a]||1))
    let dot=0,norm=0
    for(let d=0;d<3;d++){
      const i=step*a+d,r=step*b+d
      const left=xyz[i]+(xyz[r]-xyz[i])*t
      const right=xyz[i+step-3]+(xyz[r+step-3]-xyz[i+step-3])*t
      const half=(right-left)*.5
      dot+=(out[id*stride+3*j+d]-left-half)*half
      norm+=half*half
    }
    // Limit reprojection at nearly folded rails. The old coordinate is
    // still a safe local estimate at a singular cross-section.
    const width=radius[2*j+axis],base=paths[k+axis]
    const blend=clamp(norm/(width*width)*2)
    const delta=dot/max(1e-12,norm)-base
    result[2*j]=base+blend*max(-.8,min(.8,delta))
    result[2*j+1]=max(.0003,.42*width,sqrt(norm))
  }
}

// Child copies live only during rasterization. Keep the actual fiber and
// stagger the virtual ones within the lock. Optical depth accumulates before
// conversion to opacity so denser regions fill without clipping the edges.
function raster(input,strip,atlas,children,diameter,hybrid){
  const {item,axis,tile,crossed}=strip
  const {members,paths,length,radius}=item
  const {size,coverage,flow}=atlas
  const {x,y,w,h}=tile
  const accum=new Float32Array(w*h*6)
  const offsets=new Float32Array(children),ends=new Float32Array(children)
  const tapers=hybrid?new Float32Array(children):null
  const projected=hybrid?new Float32Array(2*N):null
  const span=1-axis
  for(let f=0;f<members.length;f++){
    const id=members[f],key=input.keys?.[id]??id
    const seed=hash(key+137),variation=.5+(hybrid?.5:.18)*(hash(key+349)-.5)
    const p=f*stride,start=paths[p+2],end=paths[p+stride-1]
    if(hybrid)projectRails(strip,input.out,id,p,projected)
    const sparse=hybrid?min(1,.35+members.length*.08):1
    const weight=input.wisps?.[id] ? .15 : input.inner?.[id]?1.3:1
    const strength=diameter*weight*(crossed?.78:1)*sparse
    const invLength=1/max(1e-8,end-start)
    for(let child=0;child<children;child++){
      offsets[child]=child?2*hash(key*31+child)-1:0
      ends[child]=child?1/(1-.075*hash(key*53+child)):1
      if(hybrid)tapers[child]=.56+.22*hash(key*71+child)
    }
    for(let j=1;j<N;j++){
      const l=p+3*(j-1),r=l+3
      const v0=paths[l+2],v1=paths[r+2],dv=v1-v0
      const a=max(0,ceil(v0*h-.5)),b=min(h,ceil(v1*h-.5))
      if(a>=b||dv<=0)continue
      const width=hybrid?(projected[2*j-1]+projected[2*j+1])*.5:
        (radius[2*(j-1)+axis]+radius[2*j+axis])*.5
      const left=hybrid?projected[2*j-2]:paths[l+axis]
      const across=(hybrid?projected[2*j]:paths[r+axis])-left
      const dx=across*width
      const dy=dv*length
      const inv=1/max(1e-15,dx*dx+dy*dy)
      const cos2=(dy*dy-dx*dx)*inv,sin2=2*dx*dy*inv
      // The hybrid's real hairs carry most of the fringe. A broad wispy
      // card across the forehead must not hide them or seal the part.
      const k=id*stride+j*3
      const fringe=hybrid?clamp((.079-Math.abs(input.out[k]))/.035)*
        clamp((input.out[k+2]-.056)/.03)*clamp((input.out[k+1]-1.46)/.08):0
      // The scalp/ear silhouette removes many of the inner layers from
      // view. Restore optical weight only on fibers actually draping over
      // the temple. Leave the ear bare when the cut has no such fibers.
      const temple=hybrid?clamp((Math.abs(input.out[k])-.07)/.018)*
        clamp((.075-Math.abs(input.out[k+2]))/.045)*clamp((.086-Math.abs(input.out[k+1]-1.588))/.05):0
      const scale=strength*w/(2*width)*(1-.75*fringe)*(1+1.15*temple)
      const spread=min(.32,(hybrid?.0008:.00062)/width)*w*.5
      for(let row=a;row<b;row++){
        const v=(row+.5)/h,t=clamp((v-v0)/dv)
        const q=clamp((v-start)*invLength)
        const lx=left+t*across
        const depth=clamp(.5+(axis?-.5:.5)*(paths[l+span]+t*(paths[r+span]-paths[l+span])))
        const center=(lx*.5+.5)*w-.5
        const widthPx=spread*(.45+.55*q)
        for(let child=0;child<children;child++){
          const progress=q*ends[child]
          if(progress>=1)continue
          const fade=hybrid?clamp((progress-tapers[child])/(1-tapers[child])):clamp((progress-.7)/.3)
          const mass=scale*(1-fade*fade*(3-2*fade))
          const fx=center+offsets[child]*widthPx
          if(mass<=1){
            // Subtexel line. Deposit its optical weight into two pixels.
            const left=floor(fx),k=(row*w+left)*6
            const right=mass*(fx-left)
            if(left>=0&&left<w)accumulate(accum,k,mass-right,seed,variation,cos2,sin2,depth)
            if(left>=-1&&left<w-1)accumulate(accum,k+6,right,seed,variation,cos2,sin2,depth)
          }else{
            // A tight wisp can be magnified considerably in the atlas.
            // Integrate its physical width across every covered texel.
            const a=fx+.5-mass*.5,b=a+mass
            for(let col=max(0,floor(a));col<min(w,b);col++){
              const m=min(col+1,b)-max(col,a)
              accumulate(accum,(row*w+col)*6,m,seed,variation,cos2,sin2,depth)
            }
          }
        }
      }
    }
  }
  for(let row=0;row<h;row++)for(let col=0;col<w;col++){
    const a=(row*w+col)*6,k=((row+y)*size+col+x)*4
    const mass=accum[a],inv=mass>0?1/mass:0
    const edge=hybrid?clamp(min(col+.5,w-col-.5)/max(1.5,w*.095)):1
    // Reinforce only dense, occupied regions. No dilation across a part,
    // no extra layer, no extra weight for individual sub-texel flyaways.
    const interior=hybrid?1+.22*edge*mass/(.65+mass):1
    // A quantized 1 has infinite optical depth. It would stay fully opaque
    // when the preview brings back fine strands and fades out the cards.
    coverage[k]=min(hybrid?254:255,round((1-Math.exp(-mass*edge*interior))*255))
    coverage[k+1]=round((row+.5)*255/h)
    coverage[k+2]=mass?round(accum[a+1]*inv*255):128
    // Stable per-fiber pigment follows the original paths rather than
    // atlas columns. Compensate gently for averaging in dense pockets.
    let variation=accum[a+2]*inv
    if(hybrid)variation=clamp(.5+(variation-.5)*sqrt(1+min(2,mass)))
    coverage[k+3]=mass?round(variation*255):128
    direction(flow,k,accum[a+3]*inv,accum[a+4]*inv)
    flow[k+3]=mass?round(accum[a+5]*inv*255):128
  }
}

// Accumulate in doubled-angle space, then restore the positive-V orientation.
// RG stores the *linear*, signed unit direction remapped to [0,1].
function direction(flow,k,c,s){
  const coherence=sqrt(c*c+s*s)
  const v=coherence>1e-6?clamp(.5+.5*c/coherence):1
  flow[k]=round(127.5+(s<0?-127.5:127.5)*sqrt(1-v))
  flow[k+1]=round(127.5+127.5*sqrt(v))
  flow[k+2]=round(255*min(1,coherence))
}

function gutters({size,coverage,flow},x,y,w,h,pad){
  for(let j=y-pad;j<y+h+pad;j++){
    const row=min(y+h-1,max(y,j))*size
    for(let i=x-pad;i<x+w+pad;i++){
      if(i>=x&&i<x+w&&j>=y&&j<y+h)continue
      const a=4*(row+min(x+w-1,max(x,i))),b=4*(j*size+i)
      for(let d=0;d<4;d++){
        coverage[b+d]=coverage[a+d];flow[b+d]=flow[a+d]
      }
    }
  }
}

// Preserve integrated opacity for blended rendering. Only average direction
// and pigment over occupied samples. A cutout exporter can separately request
// threshold preservation by setting options.alphaCutoff (0..1).
function downsample(prev,next,x,y,w,h,cutoff){
  const {size,flow:a,coverage:b}=prev
  const {flow,coverage}=next
  let hits=0
  const histogram=cutoff?new Uint32Array(256):null
  for(let j=y;j<y+h;j++)for(let i=x;i<x+w;i++){
    const at=4*(j*next.size+i)
    let mass=0,seed=0,variation=0,c=0,s=0,depth=0,t=0
    for(let dy=0;dy<2;dy++)for(let dx=0;dx<2;dx++){
      const p=4*((j*2+dy)*size+i*2+dx)
      const m=b[p],u=a[p]/127.5-1,v=a[p+1]/127.5-1
      const weight=m*a[p+2]/255
      if(histogram&&m>=cutoff)hits++
      mass+=m;t+=b[p+1]
      seed+=m*b[p+2];variation+=m*b[p+3]
      c+=weight*(v*v-u*u);s+=weight*(2*u*v)
      depth+=m*a[p+3]
    }
    coverage[at]=round(mass*.25)
    coverage[at+1]=round(t*.25)
    coverage[at+2]=mass?round(seed/mass):128
    coverage[at+3]=mass?round(variation/mass):128
    direction(flow,at,c/(mass||1),s/(mass||1))
    flow[at+3]=mass?round(depth/mass):128
    if(histogram)histogram[coverage[at]]++
  }
  if(!histogram||!hits)return
  let target=round(hits*.25),threshold=255
  while(threshold>1&&histogram[threshold]<target)target-=histogram[threshold--]
  const scale=max(.8,min(1.25,cutoff/threshold))
  for(let j=y;j<y+h;j++)for(let i=x;i<x+w;i++){
    const p=4*(j*next.size+i)
    coverage[p]=min(255,round(coverage[p]*scale))
  }
}

/**
 * Linear RGBA8 arrays. Coverage = opacity, arc coordinate, stable seed,
 * variation centered at 128. Flow = signed UV direction remapped to RG,
 * coherence B, relative thickness-axis position A. Mips exclude level zero.
 * Stop sampling at mips.length, beyond which separate islands would bleed.
 */
export function bakeAtlas(input,strips,size,options){
  const atlas=layer(size)
  atlas.mips=[]
  if(!strips.length)return atlas
  const hybrid=hybridCards(input,options)
  const pad=layout(strips,size,hybrid)
  const children=options.children??4,diameter=options.diameter??.00012
  if(!Number.isInteger(children)||children<1||children>16||!(diameter>0&&diameter<=.005))
    throw Error('Invalid hair coverage parameters')
  for(const strip of strips){
    raster(input,strip,atlas,children,diameter,hybrid)
    const {x,y,w,h}=strip.tile
    gutters(atlas,x,y,w,h,pad)
  }
  let previous=atlas
  for(let divisor=2;divisor<=pad;divisor*=2){
    const next=layer(size/divisor)
    for(const {tile} of strips){
      const x=tile.x/divisor,y=tile.y/divisor,w=tile.w/divisor,h=tile.h/divisor
      downsample(previous,next,x,y,w,h,round((options.alphaCutoff??0)*255))
      gutters(next,x,y,w,h,pad/divisor)
    }
    atlas.mips.push(next)
    previous=next
  }
  return atlas
}
