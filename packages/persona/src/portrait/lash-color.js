// Keep the material in linear RGB. The editor's UV picker is a UI texture.
const saturate=x=>Math.max(0,Math.min(1,x))
const b=.3
const D=5.969-.215*b+2.532*b**2-10.73*b**3+5.574*b**4+.245*b**5
const coeff=[.506,.841,1.653],red=[.343,.733,1.924]
export function lashColor({Melanin,Redness,DyeColor}){
  const amount=-Math.log(Math.max(1-saturate(Melanin),.0001)),r=saturate(Redness)
  const raw=coeff.map((base,i)=>{
    const absorb=amount*((1-r)*base+r*red[i])+(Math.log(saturate(DyeColor[i]))/D)**2
    return Math.exp(-Math.sqrt(absorb)*D)
  })
  // MF_RedHairBoost in M_Eyelashes_Cards applies this YCbCr transform.
  const y=.299*raw[0]+.587*raw[1]+.114*raw[2]
  const cb=(.5+.564*(raw[2]-y))*.935-.5,cr=(.5+.713*(raw[0]-y))*1.0650001-.5
  const boost=[y+1.402*cr,y-.34414*cb-.71414*cr,y+1.772*cb]
  return raw.map((x,i)=>x+(saturate(boost[i])-x)*r**2.2)
}
