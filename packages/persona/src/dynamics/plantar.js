import {clamp,smooth} from '../math/mesh.js'
import {padControls} from '../extremities/foot-response.js'

const fraction=(value,fallback=100)=>Number.isFinite(value)?clamp(value*.01,0,2):fallback*.01
export const padStrength=side=>Math.min(1,fraction(side?.padResponse,0))

// Do not invalidate a motion bake when a disabled or purely cosmetic
// control changes. Preserve authored toe locks, including explicit zeros.
export function motionPadInputs(digits,base){
  let result=base
  for(const side of ['left','right']){
    const value=id=>digits?.[side]?.[id]??digits?.[id]
    if(!fraction(value('padResponse'),0))continue
    if(result===base)result={left:{...base?.left},right:{...base?.right}}
    for(const {id,default:initial,max} of padControls){
      const v=value(id)
      result[side][id]=Number.isFinite(v)?clamp(v,0,max):initial
    }
  }
  return result
}

// Source loads are shares of body weight. Memory follows tissue strain,
// never ground pressure. A heel in the air cannot pull down the ankle.
function recover(current,previous,side,dt){
  const rate=current>=previous?34:5+11*fraction(side.padRecovery)
  return current+(previous-current)*Math.exp(-dt*rate)
}
export function heelSink(side,load,gap=0,previousLoad=load){
  const amount=padStrength(side)
  if(!amount||load<=0)return 0
  const strain=recover(Math.log1p(2*clamp(load,0,1)),Math.log1p(2*clamp(previousLoad,0,1)),side,.075)
  return amount*Math.min(.0058,.0055*strain*fraction(side.heelSoftness))*smooth(.0065,.00042,gap)
}

// Chamber order matches the tissue view. Local centroids follow the posed
// skin. Bind-space weights are invariant under turn-out and plantar flexion.
// The five metatarsal heads share a sheet of fat, so interpolate their
// travel across rays instead of creating ridges at ownership boundaries.
const height=[.035,.021,.021,.020,.019,.019,.013,.010,.010,.009,.008]
const travel=[.0055,.0037,.0033,.0033,.0031,.0030,.0022,.0019,.0018,.0017,.0016]
const count=height.length

export function createPlantarField(anchor,groups,freedom){
  const nodes=[]
  const rays=groups.slice(0,5).map((group,index)=>{
    let x=0,z=Infinity,end=-Infinity
    for(const k of group){
      x+=Math.abs(anchor[k])
      z=Math.min(z,anchor[k+2])
      end=Math.max(end,anchor[k+2])
    }
    return {index:index+1,x:x/group.length,z:Math.min(z,end-.013)}
  }).filter(a=>Number.isFinite(a.x)).sort((a,b)=>a.x-b.x)
  for(const [zone,group] of groups.entries())for(const k of group){
    const z=anchor[k+2],x=Math.abs(anchor[k])
    let a=0,b=0,t=0,line=.16
    if(z>.019){
      let i=0
      while(i+1<rays.length&&rays[i+1].x<x)i++
      const ray=rays[i],next=rays[i+1]
      a=ray?.index??1;b=next?.index??a
      if(next&&next.x>ray.x)t=smooth(ray.x,next.x,x)
      if(ray)line=ray.z+t*((next?.z??ray.z)-ray.z)
    }
    const head=t<.5?a:b
    const digit=zone<5?zone+6:head+5
    const witness=zone<5?digit:z>.019&&z<.074?-1:head
    // The toe/ball skin-weight boundary cuts through the web, sometimes
    // across a single triangle. Fade over the base of each digit instead.
    const tip=smooth(line-.009,line+.013,z)
    const rear=smooth(.093,.019,z)
    const mobility=zone<5?freedom[k/3]:1
    const h=height[a]+t*(height[b]-height[a])
    const band=h+rear*(height[0]-h)+tip*(height[digit]-h)
    nodes.push({k,a,b,t,rear,mobility,witness,tip,digit,band})
  }
  const array=()=>new Float64Array(count)
  const low=array(),sx=array(),sz=array(),sum=array(),depth=array(),load=array()
  const chamber=Array(count)
  // IK already lowers either the rear foot about a planted ball, or
  // the entire ankle chain. Subtract that motion from the surface solve.
  function apply(p,pressure,side,{floor=0,share,previous=share,dt=.075,heel=0,whole=0,softness=1}){
    const response=padStrength(side),spread=fraction(side.padSpread),grip=fraction(side.soleFriction)
    const strain=recover(Math.log1p(2*share),Math.log1p(2*previous),side,dt)
    low.fill(Infinity);sx.fill(0);sz.fill(0);sum.fill(0)
    let bx=0,bz=0,bw=0
    for(const {k,witness:j,rear} of nodes){
      if(j<0)continue
      const y=p[k+1]-floor+whole+heel*rear
      low[j]=Math.min(low[j],y)
      const w=smooth(height[j],0,y)
      sx[j]+=w*p[k];sz[j]+=w*p[k+2];sum[j]+=w
      if(j>0&&j<6){bx+=w*p[k];bz+=w*p[k+2];bw+=w}
    }
    if(bw){bx/=bw;bz/=bw}
    for(let j=0;j<count;j++){
      const ball=j>0&&j<6
      const acceptance=smooth(j===0?.0065:.0045,.00042,low[j])
      const compliance=fraction(j===0?side.heelSoftness:ball?side.ballSoftness:side.tipSoftness)
      depth[j]=Math.min(height[j]*.22,j===0?.0058:.006,travel[j]*strain*compliance*softness)*acceptance
      load[j]=Math.min(1,share*2)*acceptance
      if(sum[j]){sx[j]/=sum[j];sz[j]/=sum[j]}
      if(ball){
        const local=sum[j]?.22:0
        sx[j]=bx+(sx[j]-bx)*local
        sz[j]=bz+(sz[j]-bz)*local
      }
      chamber[j]={gap:low[j],travel:depth[j]*response,pressure:load[j]}
    }
    for(const {k,a,b,t,rear,mobility,band,digit,tip} of nodes){
      const applied=whole+heel*rear
      const y=p[k+1]-floor
      const h=Math.max(0,y+applied)
      if(h>band*1.65&&y>=0)continue
      const head=depth[a]+t*(depth[b]-depth[a])
      const down=head+rear*(depth[0]-head)+tip*(depth[digit]-head)
      const bearing=load[a]+t*(load[b]-load[a])
      const amount=bearing+rear*(load[0]-bearing)+tip*(load[digit]-bearing)
      // A smooth stop keeps the bottom ring grounded with a small gap
      // between successive rings. Release the correction above the pad.
      const weight=response*smooth(band*1.35,band*.44,h)
      const shift=down-applied
      const limit=shift<0?shift*response*smooth(band*1.65,0,h):Math.min(h*.98*response,shift*weight)
      const finish=Math.max(0,y-limit)
      p[k+1]=floor+finish
      pressure[k/3]=Math.max(pressure[k/3],response*amount*smooth(.003,.00012,finish))
      if(!down||!mobility||!spread)continue
      const cx=sx[a]+t*(sx[b]-sx[a]),cz=sz[a]+t*(sz[b]-sz[a])
      const dx=p[k]-cx-rear*(sx[0]-cx)-tip*(sx[digit]-cx)
      const dz=p[k+2]-cz-rear*(sz[0]-cz)-tip*(sz[digit]-cz)
      // Displaced pulp flows to the free walls. Keep the bearing surface
      // pinned at normal friction and spare the interdigital seams.
      const rim=smooth(0,band*.29,finish)*smooth(band,band*.49,finish)
      const wall=weight*rim*mobility*(1-.48*grip*smooth(band*.47,0,finish))
      const expansion=Math.min(.00365,down*spread*.64)
      const pulp=Math.min(.00055,down*spread*.28)
      const scale=wall*(expansion*(1-tip)**2+tip**2*pulp)/Math.max(.030-.021*tip,Math.hypot(dx,dz))
      p[k]+=dx*scale;p[k+2]+=dz*scale
    }
    return chamber.slice()
  }
  return apply
}
