// A smooth envelope for both the pressed skirt and its detachable chain.
// Measure only the waistband and fullest hip, then let the cloth hang clear
// of the two legs. Depth is measured down from the fitting waist in metres.
export function plaidContour(body,frame,waist){
  const p=frame.positions
  const hip=body.jointNames.indexOf('thigh_l')
  const unit=hip<0?(frame.stature||170)/170000:(waist-frame.joints[3*hip+1])/186
  let belt=0,seat=0,front=-Infinity,back=Infinity,rise=Infinity,bow=-Infinity
  for(let i=0;i<p.length;i+=3){
    const h=(waist-p[i+1])/unit
    if(h<40||h>280)continue
    const x=Math.abs(p[i])/unit,z=p[i+2]/unit
    if(h<60){
      belt=Math.max(x,belt)
      rise=Math.min(z,rise)
      front=Math.max(z,front)
    }
    if(h>160){
      seat=Math.max(x,seat)
      back=Math.min(z,back)
      bow=Math.max(z,bow)
    }
  }
  // Below the hip the flare continues but the back drops almost vertically.
  const at=(angle,depth)=>{
    const h=depth/unit,s=Math.sin(angle),c=Math.cos(angle)
    const t=Math.max(0,Math.min(1,(h-50)/175)),blend=t*t*(3-2*t)
    const width=belt+9+.23*(h-50)+(seat-belt-34)*blend+5*(1-Math.exp(-Math.max(0,h-50)/40))
    const f=front+4+(bow-front-3)*blend+.126*Math.max(0,h-110)
    const r=rise-5+(back-rise-9)*(1-((1-t)**1.45))-.123*Math.max(0,h-190)
    return {
      x:unit*width*s*(1+.215*c*c),
      z:unit*(f+r+(f-r)*c*(1+.165*s*s))*.5
    }
  }
  at.unit=unit
  return at
}
