// A common optical response for the living cuticle geometry and the
// surrounding hand in the skin shader. Work in linear RGB in both cases.
const undertone=[-.148,.014,.145],capillaries=[.012,-.351,-.334]
const vector=rgb=>'vec3('+rgb.join(',')+')'
export const handColorGLSL=`
const vec3 handUndertone=${vector(undertone)};
const vec3 handBlood=${vector(capillaries)};
`

export function handTone(color,detail,warmth){
  const saturation=(detail?.saturation??0)*.0077
  const light=2**((detail?.lightness??0)*.01)
  const cool=(detail?.cool??0)*.01
  const grey=.2126*color.r+.7152*color.g+.0722*color.b
  const channel=(x,i)=>Math.max(0,x+(x-grey)*saturation)*light*Math.exp(undertone[i]*cool+capillaries[i]*warmth)
  return color.setRGB(channel(color.r,0),channel(color.g,1),channel(color.b,2))
}
