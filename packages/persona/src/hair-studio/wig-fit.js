import {extent,inferUp} from '../conform/import-axis.js'
import {hairline} from '../portrait/scalp.js'

const {min,max,round,abs,sqrt}=Math

// Sample a head in units of 100 mm. Treat the face as clear space.
function template(){
  const scalp=[],open=[],goldenAngle=Math.PI*(3-sqrt(5))
  for(let j=0;j<96;j++){
    const a=goldenAngle*j,y=(j+.5)/48-1,r=sqrt(1-y*y)
    const x=r*Math.sin(a),z=r*Math.cos(a)
    if(Math.asin(y)>hairline(Math.atan2(x,z),false))scalp.push(.85*x,1.11*y,1.05*z)
    else if(z>.5||y<-.75)open.push(.85*x,1.25*y,1.05*z)
  }
  return [scalp,open]
}
const [cap,face]=template()

// Use a fixed grid so centimetres, metres and translated assets agree.
function distanceField({positions,indices},width){
  const plane=width*width
  if(!indices.length||indices.length>600000||positions.length>1800000)return
  const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity]
  for(let i=0;i<positions.length;i+=3)for(let d=0;d<3;d++){
    lo[d]=min(lo[d],positions[i+d]);hi[d]=max(hi[d],positions[i+d])
  }
  const span=hi.map((x,d)=>x-lo[d]),scale=(width-3)/max(...span)
  if(!Number.isFinite(scale)||min(...span)*scale<6)return
  const [w,h,l]=span.map(x=>x*scale),grid=new Float32Array(width**3).fill(1e5)
  const origin=[w,h,l].map(v=>.5*(width-1-v))
  const verts=new Float32Array(positions.length)
  for(let i=0;i<verts.length;i++)verts[i]=(positions[i]-lo[i%3])*scale+origin[i%3]
  // Mark the surface, subdividing only large triangles.
  let budget=3000000
  for(let j=0;j<indices.length;j+=3){
    const a=indices[j]*3,b=indices[j+1]*3,c=indices[j+2]*3
    const x=verts[a],y=verts[a+1],z=verts[a+2]
    const dx=verts[b]-x,dy=verts[b+1]-y,dz=verts[b+2]-z
    const ex=verts[c]-x,ey=verts[c+1]-y,ez=verts[c+2]-z
    const n=max(1,Math.ceil(max(abs(dx),abs(dy),abs(dz),abs(ex),abs(ey),abs(ez))))
    budget-=(n+1)*(n+2)/2
    if(budget<0||!Number.isFinite(n))return
    for(let u=0;u<=n;u++)for(let v=0;v<=n-u;v++){
      const k=round(x+(u*dx+v*ex)/n)+width*round(y+(u*dy+v*ey)/n)+plane*round(z+(u*dz+v*ez)/n)
      grid[k]=0
    }
  }

  // Lower envelope of 1D parabolas, once along each axis.
  // Exact squared Euclidean distance transform of occupied cells.
  const ids=new Int16Array(width),cost=new Float32Array(width),start=new Float32Array(width)
  for(const step of [1,width,plane])for(let i=0;i<grid.length;i+=width*step)for(let b=i;b<i+step;b++){
    let n=-1
    for(let x=0;x<width;x++){
      const f=grid[b+x*step]
      if(f>1e4)continue
      let s
      while(n>=0){
        const a=ids[n]
        s=.5*(x+a+(f-cost[n])/(x-a))
        if(s>start[n])break
        n--
      }
      ++n;ids[n]=x;cost[n]=f;start[n]=n?s:-Infinity
    }
    if(n<0)continue
    for(let x=0,k=0;x<width;x++){
      while(k<n&&start[k+1]<x)k++
      grid[b+x*step]=cost[k]+(x-ids[k])**2
    }
  }
  for(let i=0;i<grid.length;i++)grid[i]=sqrt(grid[i])
  return {w,h,l,sample}

  function sample(x,y,z){
    const a=round(x+origin[0]),b=round(y+origin[1]),c=round(z+origin[2])
    if(a<0||a>width-1||b<0||b>width-1||c<0||c>width-1)return Infinity
    return grid[a+b*width+c*plane]
  }
}

// A keyed bust uses the visible mannequin instead. Only estimate a head
// from the hollow space when importing a hair-only GLB or OBJ.
function estimate(data,width){
  const field=distanceField(data,width)
  if(!field)return
  const {w,h,l,sample}=field
  // Cardinal views differ between authoring tools. Search the same grid
  // in each, then refine the best head position and radius in that view.
  const choices=[]
  for(const yaw of [0,-90,90,180]){
    const c=round(Math.cos(yaw*Math.PI/180)),s=round(Math.sin(yaw*Math.PI/180))
    const rotate=p=>p.map((v,i)=>i%3===1?v:i%3===0?c*v-s*p[i+2]:c*v+s*p[i-2])
    const crown=rotate(cap),clear=rotate(face)
    const across=s?l:w
    let best={score:-Infinity}

    function rate(x,y,z,r){
      if(sample(x,y,z)<r*.40)return
      if(h-y>r*2.57||h-y<.89*r)return
      if(r<across/5||r>across*.68)return
      // Reward support near the scalp and penalize hair inside the skull.
      let fit=0,block=0,hits=0
      for(let k=0;k<crown.length;k+=3){
        const a=crown[k]*r,b=crown[k+1]*r,d=crown[k+2]*r
        const dist=sample(x+a*1.13,y+b*1.13,z+d*1.13)/r
        const inner=sample(x+a*.62,y+b*.62,z+d*.62)/r
        fit+=max(0,1-dist/.32)
        if(dist<.18)hits++
        block+=max(0,1-inner/.30)
      }
      let closed=0
      for(let k=0;k<clear.length;k+=3){
        const a=clear[k]*r,b=clear[k+1]*r,d=clear[k+2]*r
        closed+=max(0,1-min(sample(x+a,y+b,z+d),sample(x+a*.67,y+b*.67,z+d*.67))/.27)
      }
      const blocked=closed*3/clear.length

      // Keep a clear line of sight in front of the face. A dense fringe
      // may cross some of these rays, so only penalize the blocked fraction.
      let shield=0
      for(const eye of [-.4,-.2,0,.2,.4])for(const down of [-.05,-.3,-.55,-.8,-1.05]){
        const fx=x+r*eye*c,fz=z+r*eye*s,fy=y+r*down
        let dist=r
        for(let k=.8;k<2.8;k+=.13)dist=min(dist,sample(fx-s*r*k,fy,fz+c*r*k))
        shield+=max(0,1-dist/(r*.18))
      }
      const cost=shield/25
      const score=(fit-block)*3/crown.length-.42*blocked-.78*cost-.1*abs(x/w-.5)-.1*abs(z/l-.5)
      if(score>best.score)best={score,x,y,z,r,blocked,hits:hits*3/crown.length}
    }

    for(let r=across/4.8;r<across*.65;r*=1.18)for(let v=1.12;v<2.4;v+=.25)
      for(let u=0;u<5;u++)for(let t=0;t<5;t++)rate(w*(.28+.11*u),h-v*r,l*(.28+.11*t),r)
    if(!Number.isFinite(best.score))continue
    for(const step of [.09,.06,.03]){
      const {x,y,z,r}=best
      for(let u=-1;u<=1;u++)for(let v=-1;v<=1;v++)for(let t=-1;t<=1;t++)for(let q=-1;q<=1;q++)
        rate(x+u*r*step,y+v*r*step,z+t*r*step,r*(1+q*step))
    }
    const {x,y,z,r}=best,a=(w*.5-x)*100/r,b=(l*.5-z)*100/r
    // Convert the fitted centre to the existing width-based sliders.
    // The pivot is the top of the mesh, 127 mm above the scalp centre.
    const fit={scale:round(100*across/(2.2*r)),x:round(c*a+s*b),
      y:round((h-y)*100/r-127),z:round(10-s*a+c*b),yaw}
    choices.push({...best,fit})
  }
  choices.sort((a,b)=>b.score-a.score)

  // A partial, solid, or symmetric mesh may fit several ways. Only
  // initialize the sliders for a supported, unambiguous pose in range.
  const [first,next]=choices
  if(!next||first.score<.60||first.score-next.score<.15||first.hits<.8||first.blocked>.15)return
  const {fit}=first
  // Another hollow in a lock may also resemble a scalp. Ask the artist
  // to place it if the inferred centre is more than a head radius away
  // from the usual top-centred fit, even when the local score is high.
  if(fit.scale>220||fit.scale<40||Math.hypot(fit.x/85,fit.y/111,(fit.z-10)/105)>1)return
  return fit
}

// A hollow lock can look like a second head, especially on a tilted
// mesh. Require the same placement at an independent grid resolution.
export function wigFit(data){
  const a=estimate(data,68)
  if(!a)return
  const b=estimate(data,53)
  if(!b||a.yaw!==b.yaw||abs(a.scale-b.scale)>.15*min(a.scale,b.scale))return
  if(Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z)>25)return
  return a
}

// Keep the original file coordinates for refitting. Probe a Z-up OBJ in
// the same frame the preview uses, under the usual distance-field limits.
export function wigPlacement(data,obj){
  const {positions,indices}=data
  const guess=obj?inferUp(extent(positions),'hair'):'y'
  const fits={}
  if(guess!=='z')fits.y=wigFit(data)
  if(guess!=='y'&&!fits.y&&indices.length<=600000&&positions.length<=1800000){
    const upright=positions.slice()
    for(let i=1;i<positions.length;i+=3){
      upright[i]=positions[i+1]
      upright[i+1]=-positions[i]
    }
    fits.z=wigFit({positions:upright,indices})
  }
  const up=guess||(fits.z?'z':'y')
  return {up,fit:fits[up]}
}
