// Each lid effect uses a soft band with a separate falloff right at the rim.
// The names also identify editable fields in existing material documents.
const edges=['Outer','Top','Inner','Bottom']
const masks=[]
const shell={
  'Blur Size':.23,ShadowMultiply:.5,
  'Blur color':[1,1,1,1],ShadowTint:[1,.96,.95,1]
}
function band(effect,radii,hardness){
  const channels=edges.map(edge=>edge+effect)
  masks.push(channels)
  channels.forEach((channel,i)=>{
    shell[channel+'_Radius']=radii[i]
    shell[channel+'_Hardness']=hardness
  })
}
band('Blur',[.16,.24,.19,.28],.3)
band('BlurBorder',[0,0,0,0],.1)
band('Shadow',[0,.6,.15,0],.23)
band('ShadowBorder',[0,.04,.05,0],.08)

const tear={Opacity:.025,FadeStart:.1,FadeEnd:.4,DepthOffset:.025}
// Eight opposed pairs keep the blur centered even at high strengths.
// Uniform area spacing avoids concentrating taps around the pupil.
const offsets=[]
for(let i=0;i<8;i++){
  const angle=i*Math.PI*(Math.sqrt(5)-1)/2
  const r=Math.sqrt((i+.5)/8),x=r*Math.cos(angle),y=r*Math.sin(angle)
  offsets.push([x,y],[-x,-y])
}
export const graph={
  masks,shell,tear:{...tear,Metallic:1},offsets,blurScale:.42,
  normalScale:2,normalStrength:.55,shift:.06,frequency:4.4868221
}
export const surfaces={
  EyeShell:{asset:'Eye shell',parent:'Humanoit/EyeShell',parameters:shell,textures:{}},
  LacrimalFluid:{asset:'Tear film',parent:'Humanoit/LacrimalFluid',parameters:tear,textures:{}}
}
