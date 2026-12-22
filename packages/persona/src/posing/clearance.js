// Fast, pose-dependent soft tissue contact for the fixed DNA topology.
// All patch coordinates use the canonical material domain. Joint motion,
// local compression and the collision plane come from the current fit.
import {smooth,topology} from '../math/mesh.js'

const band=(x,a,b,c,d)=>smooth(a,b,x)*smooth(d,c,x)
export function createClearance(data){
  const a=data.anchor
  const {offsets,neighbors}=data.topology??topology(a.length/3,data.triangles)
  const joint=Object.fromEntries(data.jointNames.map((k,i)=>[k,i]))
  const arms=[[],[]],sides=[[],[]],fold=[[],[]],flex=[],bend=[],inner=[]
  const seg=['_l','_r'].map(tag=>({arm:joint['upperarm'+tag],thigh:joint['thigh'+tag],calf:joint['calf'+tag]}))
  for(let i=0;i<a.length;i+=3){
    const x=Math.abs(a[i]),y=a[i+1],z=a[i+2],h=+(a[i]<0)
    if(x>.245&&y<1.162)arms[h].push(i)
    if(x>.095&&x<.21&&y>.625&&y<1.162)sides[h].push(i)
    if(y>.97&&y<1.38&&x>.05&&x<.42){
      const t=x-.180-.16*Math.max(0,1.244-y)
      const w=band(y,1.01,1.095,1.312,1.365)*band(z,-.152,-.101,.075,.117)*band(t,-.118,-.091,.147,.195)
      if(w>0){
        const patch=band(y,1.061,1.19,1.307,1.358)*band(t,-.09,-.027,.043,.126)
        const crest=band(y,1.205,1.243,1.292,1.335)*band(t,-.047,-.01,.012,.044)
        fold[h].push({
          i,crest,side:Math.sign(t),gap:.16*t,
          height:Math.max(-.2,Math.min(1.75,(1.257-y)/.061)),
          pressure:w*band(z,-.138,-.093,.018,.067),
          weight:w*patch*(.86+.124*crest)
        })
      }
    }
    if(y>.32&&y<.66){
      const w=band(y,.367,.426,.532,.59)*smooth(.002,-.027,z)
      if(w>0)bend.push({i,w,h})
    }
    if(y>.6&&y<.84&&x<.092&&x>.0001){
      // Fitting every wall of the medial crease to a single plane crushes
      // the long, narrow faces at its apex. Preserve row spacing there by
      // sampling the radius from the anchor mesh's curved midline.
      const apex=.7797+2.45*(z-.037)**2
      const radius=Math.hypot(x,2*(y-apex))
      const local=band(y,.751,.767,.79,.806)*band(z,-.023,.008,.044,.09)*smooth(.022,.011,x)
      const gap=.0008+local*Math.max(0,Math.min(.0042,.55*radius-.00125))
      inner.push({i,h,gap,w:band(y,.6,.668,.780,.834)*smooth(.0001,.002,x)})
    }
    if(y>.68&&y<1&&x<.17){
      const w=band(y,.696,.769,.889,.987)*smooth(.155,.064,x)*smooth(-.065,.006,z)
      if(w>0)flex.push({i,w,h,crease:smooth(.062,.022,x)*band(y,.69,.75,.805,.9)*smooth(.149,.086,z)})
    }
  }
  const landmarks=[1,-1].map(s=>{
    function closest(x,y,z){
      let d=Infinity,k=0
      for(let i=0;i<a.length;i+=3){
        const ds=(a[i]-s*x)**2+(a[i+1]-y)**2+(a[i+2]-z)**2
        if(ds<d){d=ds;k=i}
      }
      return k
    }
    return [closest(.179,1.255,-.034),closest(.182,1.257,-.037),
            closest(.162,1.197,-.03),closest(.221,1.195,-.037)]
  })
  const grid=new Float32Array(64*64)
  function placeArms(p,joints,angles){
    // Project the side wall into a sagittal height field. Small extra
    // abduction clears the hand and elbow on broader builds.
    let dirty=false
    for(let h=0;h<2;h++){
      const {arm}=seg[h],s=h?-1:1
      const a=9*arm+4
      if(angles[a]<.07)continue
      const y0=joints[3*arm+1],z0=joints[3*arm+2]
      const key=i=>Math.floor((p[i+1]-y0)*60+56)*64+Math.floor((p[i+2]-z0)*60+32)
      grid.fill(-1)
      for(const i of sides[h]){
        const k=key(i)
        grid[k]=Math.max(grid[k],p[i]*s)
      }
      let correction=0
      for(const i of arms[h]){
        const dy=y0-p[i+1]
        if(dy<.245||dy>.9||Math.abs(p[i+2]-z0)>.45)continue
        const k=key(i)
        const x=Math.max(grid[k],grid[k+1]-.003,grid[k-1]-.003,grid[k-64]-.003,grid[k+64]-.003)
        correction=Math.max(correction,(x-s*p[i]+.006)/dy)
      }
      if(correction>.0001){
        angles[a]-=Math.min(.20,1.08*correction)
        dirty=true
      }
    }
    return dirty
  }
  const ids=new Int32Array(a.length/3),weights=new Float32Array(ids.length),source=new Float32Array(a.length)
  let count=0
  function add(i,w){
    if(w<=0)return
    ids[count]=i;weights[count]=w;count++
  }
  // Screened Laplacian on the narrow fold only. Alternating sweep order
  // avoids a directional bias from the mesh's vertex numbering.
  function relax(p,passes){
    for(let k=0;k<count;k++){
      const i=ids[k]
      source[i]=p[i];source[i+1]=p[i+1];source[i+2]=p[i+2]
    }
    for(let it=0;it<passes;it++){
      for(let cursor=0;cursor<count;cursor++){
        const k=(it&1)?count-cursor-1:cursor
        const i=ids[k],j=i/3,w=weights[k],end=offsets[j+1]
        let x=0,y=0,z=0
        for(let q=offsets[j];q<end;q++){
          const b=3*neighbors[q]
          x+=p[b];y+=p[b+1];z+=p[b+2]
        }
        const r=w/(end-offsets[j]),t=1-w
        p[i]=source[i]*t+x*r;p[i+1]=source[i+1]*t+y*r;p[i+2]=source[i+2]*t+z*r
      }
    }
  }
  function relief(p,palette,angles){
    count=0
    const b=12*joint.spine_04
    for(let h=0;h<2;h++){
      const s=h?-1:1
      const u=palette[b]*s,v=palette[b+4]*s,w=palette[b+8]*s
      const project=i=>p[i]*u+p[i+1]*v+p[i+2]*w
      // The fold follows the local frame of the upper spine. Two opposing
      // landmark pairs define its center line at the apex and lower border.
      const [c,d,e,f]=landmarks[h]
      const apex=(project(c)+project(d))*.5
      const low=(project(e)+project(f))*.5
      const adduction=angles[9*seg[h].arm+4]
      const active=smooth(.001,.084,adduction)
      const gapAtFold=project(d)-project(c)
      const crossing=smooth(.008,-.001,gapAtFold)*active
      const rootPressure=smooth(.012,.005,gapAtFold)*active
      const forward=smooth(-.47,-.91,angles[9*seg[h].arm+5])
      if(Math.max(rootPressure,forward)===0)continue
      for(const {i,side,height,gap,pressure,weight,crest} of fold[h]){
        const center=apex+height*(low-apex)
        const depth=(center+gap-project(i))*side
        const delta=side*pressure*crossing*.002*Math.log1p(Math.exp(Math.min(40,depth/.002)))
        p[i]+=u*delta;p[i+1]+=v*delta;p[i+2]+=w*delta
        add(i,weight*Math.max(crossing,forward,crest*rootPressure))
      }
    }
    const knee=seg.map(({calf})=>smooth(.81,1.24,Math.abs(angles[9*calf+5])))
    for(const {i,w,h} of bend)add(i,.991*w*knee[h])
    const flexion=seg.map(({thigh})=>Math.abs(angles[9*thigh+5])+Math.abs(angles[9*thigh+4]))
    const factor=smooth(.008,.048,Math.max(...flexion))
    const wide=smooth(.056,.246,Math.max(...flexion))
    for(const {i,w,crease} of flex)add(i,.989*w*(wide+crease*(factor-wide)))
    relax(p,19)
    if(factor){
      const b=12*joint.pelvis
      const u=palette[b],v=palette[b+4],w=palette[b+8]
      for(const {i,w:m,h,gap} of inner){
        const x=(p[i]-palette[b+3])*u+(p[i+1]-palette[b+7])*v+(p[i+2]-palette[b+11])*w
        const s=h?-1:1
        if(s*x<gap+.0052){
          const d=m*factor*s*smooth(.659,.733,a[i+1])*.001*Math.log1p(Math.exp(Math.min(40,(gap-s*x)*1e3)))
          p[i]+=d*u;p[i+1]+=d*v;p[i+2]+=d*w
        }
      }
    }
  }
  return {placeArms,relief}
}
