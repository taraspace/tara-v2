import {HEAD} from './archive.js'

// Corrective in the welded template's millimetre frame. Cache the weights
// on rest skin so the fold travels with each cheek as the rig moves.
export function smileCorrective(db,anchor){
  const pulls=['mouthCornerPullL','mouthCornerPullR'].map(id=>db.raw.indexOf(id))
  const sides=[[],[]]
  const bell=x=>Math.exp(-x*x)
  for(let i=0;i<3*HEAD;i+=3){
    const X=1000*anchor[i],x=Math.abs(X),y=1000*anchor[i+1]-1600,z=1000*anchor[i+2]
    if(x<12||x>61||y< -82||y> -14||z<80||db.mask[i/3]<.99)continue
    // Curve from the alar base to the outside of the commissure.
    // Stop short of the lip seal, roll the compressed tissue up and out.
    const t=Math.max(0,Math.min(1,(-y-34)/33))
    const d=x-(18.5+19*t-5*t*t)
    const skin=bell((z-116+6*t)/13)
    const fold=skin*bell(d/(3.1+1.2*t))*bell((y+53)/14)
    const pad=skin*bell((d-7)/8)*bell((y+45)/16)
    if(fold+pad<.001)continue
    sides[X>0?0:1].push(i,Math.sign(X)*.32*pad,.93*pad,.98*pad-1.27*fold)
  }
  return (p,raw,amount)=>{
    const strength=Math.max(0,Math.min(100,Number(amount)||0))*.00001
    if(strength)for(let side=0;side<2;side++){
      const w=strength*raw[pulls[side]]
      if(!w)continue
      const a=sides[side]
      for(let j=0;j<a.length;j+=4){
        const i=a[j]
        p[i]+=w*a[j+1];p[i+1]+=w*a[j+2];p[i+2]+=w*a[j+3]
      }
    }
    return p
  }
}
