// The neutral face UV tile wraps both lip rolls around a narrow slit.
// Keep the paint in this space so it stretches with an opening mouth.
const size=2048,cx=size/2,cy=1200
const bell=t=>Math.exp(-t*t)
const smooth=x=>x<=0?0:x>=1?1:x*x*(3-2*x)

export async function lipMask(id){
  if(id!=='Natural'&&id!=='Cupid'&&id!=='Hollywood')throw Error('Unknown lipstick style.')
  const data=new Uint8Array(size*size)
  const radius=174,softness=4.6
  const cupid=id==='Cupid',hollywood=id==='Hollywood'
  const upper=cupid?83.5:hollywood?84:85,lower=hollywood?78:77
  for(let x=cx-180;x<cx+180;x++){
    const dx=x+.5-cx,u=Math.abs(dx)/radius
    // Draw a pair of peaks across the philtrum. Hollywood fills in
    // the central dip, while Cupid brings the peaks to sharp points.
    const bow=cupid?10*Math.max(0,1-u/.235)-1.2*bell((u-.235)/.06):
      hollywood?8*bell(u/.18):10*bell(u/.155)
    const top=upper*Math.pow(Math.max(0,1-u*u),.66)+(cupid?1.5:2)*bell((u-.6)/.28)-bow
    const bottom=lower*Math.pow(Math.max(0,1-u**2.55),.59)
    const center=cy+.4*Math.cos(8*u)
    const core=bell(u/.55)
    const inner=6+5*core,blend=3+6*core
    for(let y=cy-94;y<cy+88;y++){
      const h=y+.5-center
      const edge=Math.min(h+top,bottom-h,radius-Math.abs(dx))
      if(edge<=-softness)continue
      const ripple=.14*Math.sin(.19*dx+.12*h)+.09*Math.cos(.33*dx-.25*h)
      const rim=smooth(.5+.5*(edge+ripple)/softness)
      // Roll off at the wet line, rounding the seal at both corners.
      const gap=Math.hypot(Math.max(0,Math.abs(dx)-157),h)-inner
      data[y*size+x]=Math.round(255*rim*smooth(.5+.5*gap/blend))
    }
  }
  return {size,channels:1,data}
}
