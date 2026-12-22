import {smooth} from '../math/mesh.js'

// A circumference alone cannot describe the profile of an arm. In each
// segment's local section, scale the width and depth independently so the
// profile can be tuned while preserving the elbow and wrist trajectories.
function section(start,end,p,upper,profile){
  const dx=p[end]-p[start],dy=p[end+1]-p[start+1],dz=p[end+2]-p[start+2]
  const len=Math.hypot(dx,dy,dz),ux=dx/len,uy=dy/len,uz=dz/len
  const q=Math.hypot(ux,uy)
  const ax=-uy/q,ay=ux/q
  const bx=-uz*ay,by=uz*ax,bz=ux*ay-uy*ax
  return function warp(pos,i,x,y,z,strength,gain){
    const vx=x-p[start],vy=y-p[start+1],vz=z-p[start+2]
    const t=(vx*ux+vy*uy+vz*uz)/len
    const mask=upper?smooth(-.19,.27,t)*smooth(1.06,.78,t):smooth(-.2,.21,t)*smooth(.98,.43,t)
    // Independent local gains retain the fitted elbow and wrist centers.
    const local=profile?profile(t):0
    if(!mask&&!local)return
    const a=(vx*ax+vy*ay)*(.18*strength*mask+local*gain)
    const b=(vx*bx+vy*by+vz*bz)*(-.072*strength*mask)
    pos[i]+=a*ax+b*bx;pos[i+1]+=a*ay+b*by;pos[i+2]+=b*bz
  }
}
export function armSections(data,rest,detail,p,joints){
  const fore=(detail.forearmProfile||0)*.01,upper=(detail.armProfile||0)*.01
  const {armCap=0,wristTaper=0,forearmTaper=0}=detail
  if(!fore&&!upper&&!armCap&&!wristTaper&&!forearmTaper)return
  const cap=armCap?t=>armCap*.01*smooth(-.1,.19,t)*smooth(.53,.32,t):null
  const taper=wristTaper||forearmTaper?t=>.01*(
    wristTaper*smooth(.71,.99,t)*smooth(1.26,1.02,t)+
    forearmTaper*smooth(.19,.47,t)*smooth(.71,.49,t)
  ):null
  const name=k=>3*data.jointNames.indexOf(k)
  const base=rest.joints
  for(const s of [1,-1]){
    const sign=s===1?'_l':'_r'
    const e=name('lowerarm'+sign),w=name('hand'+sign),u=name('upperarm'+sign)
    const forearm=section(e,w,base,false,taper),arm=section(u,e,base,true,cap)
    const transform=(pos,i,f)=>{
      const x=pos[i],y=pos[i+1],z=pos[i+2]
      arm(pos,i,x,y,z,upper*f,f)
      forearm(pos,i,x,y,z,fore*f,f)
    }
    for(let v=0;v<data.vertexCount;v++){
      const i=v*3
      if(data.anchor[i]*s<.138||data.anchor[i+1]<.901)continue
      const r=data.regions
      const gain=Math.min(1,r.bicep[v]+r.elbow[v]+r.forearm[v]+r.wrist[v])
      if(gain>0)transform(p,i,gain)
    }
    for(let j=0;j<data.jointNames.length;j++){
      const key=data.jointNames[j]
      if(key.endsWith(sign)&&/^(lowerarm|upperarm|wrist)_/.test(key)&&3*j!==e&&3*j!==u)transform(joints,j*3,1)
    }
  }
}
