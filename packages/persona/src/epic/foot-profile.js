import {clamp,smooth} from '../math/mesh.js'

export const footProportions=[
  ['footReach','Ankle to toe length',-15,18,'%'],
  ['footZ','Foot forward',-18,18,'mm'],
  ['ankleCuff','Lower ankle width',-20,22,'%'],
  ['toeLine','Toe row offset',-14,14,'mm'],
  ['heelContour','Sole rounding',0,9,'mm'],
  ['achilles','Achilles depth',-10,10,'mm'],
  ['outerSlope','Outer foot slope',-8,8,'mm'],
  ['archSlope','Instep projection',-12,12,'mm']
].map(([id,label,min,max,unit])=>({id,label,min,max,unit,step:.5,default:0}))

// Work in the current ankle-to-ball frame, after the global foot size and
// ankle placement. The same continuous displacement moves the skin, ankle
// and toe chains. Keep the heel centre and metatarsal heads planted.
export function footProfile(rest,data,settings){
  const reach=(settings.footReach??0)*.01,shift=(settings.footZ??0)*.001
  const width=(settings.ankleCuff??0)*.01,arch=(settings.archSlope??0)*.001
  const line=(settings.toeLine??0)*.001
  const roll=(settings.heelContour??0)*.001,tendon=(settings.achilles??0)*.001
  const slope=(settings.outerSlope??0)*.001
  if(!reach&&!shift&&!width&&!arch&&!line&&!roll&&!tendon&&!slope)return
  function frame(side){
    const a=3*data.jointNames.indexOf('foot_'+side),b=3*data.jointNames.indexOf('ball_'+side)
    if(a<0||b<0)return
    const p=rest.joints,x=p[a],y=p[a+1],z=p[a+2]+(settings.ankleZ??0)*.001
    const dx=p[b]-x,dz=p[b+2]-p[a+2],span=Math.hypot(dx,dz)
    const length=span*(1+(settings.foot??0)*.01)
    if(!(length>.01&&y>.01))return
    // On short feet the instep ramps span just 23% and 33% of the
    // lever. Limit their slopes so even maximum shortening cannot
    // reverse the order of vertices along the foot.
    const instep=clamp(arch,-.10*length,.14*length)
    return {x,y,z,u:dx/span,v:dz/span,length,instep,sign:Math.sign(x),
      offset:clamp(line,-.14*length,.14*length),rim:Math.min(roll,.105*y),
      rear:clamp(tendon,-.12*length,.12*length),slope:clamp(slope,-.066*length,.066*length)}
  }
  const left=frame('l'),right=frame('r')
  if(!left&&!right)return
  const top=2.4*Math.max(left?.y??0,right?.y??0)
  return (p,i)=>{
    if(p[i+1]>=top)return
    const f=p[i]<0?right:left
    if(!f)return
    const h=p[i+1]/f.y,dx=p[i]-f.x,dz=p[i+2]-f.z
    const along=dx*f.u+dz*f.v,t=along/f.length
    const falloff=smooth(2.4,1.12,h)
    const cuff=smooth(.94,1.43,h)*smooth(2.15,1.33,h)
    // Preserve the heel. The ankle-to-toe lever acts along the foot's
    // own axis while instep fullness fades out before either end.
    const fore=reach*along*smooth(0,.45,t)*smooth(1.18,.57,h)
    const roof=f.instep*smooth(.12,.35,t)*smooth(1.05,.72,t)*smooth(.32,.88,h)*falloff
    // Round the rim of the heel and continue into the arch. The centre
    // of the heel and the ball carry the load, even at full rounding.
    const lateral=f.sign*(dx*f.v-dz*f.u)/f.length
    const archLift=smooth(.09,.42,t)*smooth(.84,.50,t)
    const edge=smooth(.10,.29,Math.abs(lateral))*smooth(.85,.45,t)
    const heel=smooth(0,-.32,t)
    const lift=1-(1-heel)*(1-archLift)*(1-edge)
    p[i+1]+=f.rim*lift*smooth(.5,.035,h)
    // Let the Achilles narrow above the heel without changing the
    // front of the ankle or the pivot used by the pose solver.
    const rear=f.rear*smooth(-.015,-.30,t)*smooth(.84,1.51,h)*smooth(2.28,1.70,h)
    // Tilt the outer midfoot wall and move all five rays and webs
    // together. Both actions fade before the ankle.
    const outer=smooth(.08,.32,lateral)*smooth(-.11,.17,t)*smooth(1.08,.76,t)
    const flare=f.slope*outer*(2*smooth(.21,.5,h)-1)*smooth(.92,.51,h)
    const row=f.offset*smooth(.70,1.42,t)*smooth(.9,.5,h)
    const across=f.sign*(row+flare)
    p[i]+=across*f.v+dx*width*cuff+f.u*(fore+roof)
    p[i+2]+=-across*f.u+shift*falloff+f.v*(fore+roof)-rear
  }
}
