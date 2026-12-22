import {smooth} from '../math/mesh.js'

// Profile offsets are in mm. Optional fifth entry sets the minimum. Each row names
// the measurement whose pin disables its automatic adjustment.
export const neckSections=[
  ['throatTop','Under the jaw',10,10],
  ['throatBase','Lower throat',12,9],
  ['neckChest','Throat to collarbone',14,9],
  ['collarChest','Collarbone to chest',12,9],
  ['napeTop','Skull to nape',10,10],
  ['napeMid','Middle nape',12,10],
  ['napeBase','Nape to shoulders',14,9],
  ['neckBack','Shoulders to upper back',14,9],
  ['napeSlope','Nape slope',15,9,0],
  ['trapezius','Trapezius height',22,23,-6],
  ['shoulderBlade','Shoulder blade depth',12,21]
]

// Smooth, overlapping cubic basis functions in template space. Moving
// one section has a continuous slope through both adjacent sections.
// Keep the deformation on the skin, clear of the jaw, arms and spine.
function band(y,center,radius){
  const t=Math.abs(y-center)/radius
  return t>=2?0:t<1?1-1.5*t*t+.75*t*t*t:.25*(2-t)**3
}
export function shapeNeck(anchor,p,config){
  const values=neckSections.map(([key,,limit,,min=-limit])=>Math.max(min,Math.min(limit,Number(config[key])||0)))
  if(!values.some(Boolean))return
  const [throat,lower,collar,chest,upper,nape,base,back,slope,trap,blade]=values
  for(let i=0;i<p.length;i+=3){
    const x=Math.abs(anchor[i]),y=anchor[i+1],z=anchor[i+2]
    if(y<1.18||y>1.57||x>.18)continue
    // Open the compressed rings above the shoulder blades. The upper
    // nape rises and the upper back descends, leaving the skull fixed.
    const rear=smooth(.005,-.065,z)*smooth(.152,.048,x)
    const stretch=smooth(1.26,1.403,y)*smooth(1.549,1.485,y)*(1.50*smooth(1.405,1.49,y)-1)
    const crest=smooth(.172,.056,x)*smooth(1.363,1.461,y)*smooth(1.534,1.465,y)*
      smooth(-.078,-.028,z)*smooth(.052,.002,z)
    p[i+1]+=.001*(slope*rear*stretch+trap*crest)
    p[i+2]+=.001*slope*rear*band(y,1.419,.046)*.43
    if(z>0){
      const w=smooth(.002,.045,z)*smooth(.132,.052,x)*smooth(1.495,1.467,y)*smooth(.11,.07,z)
      const d=throat*band(y,1.472,.032)+lower*band(y,1.445,.027)+
        collar*band(y,1.420,.026)+chest*band(y,1.389,.037)
      p[i+2]+=.001*w*d
    }else{
      const w=smooth(-.005,-.05,z)*smooth(.172,.068,x)*smooth(1.565,1.52,y)
      // Carry depth farther down the back as the slope opens, so the
      // lower edge of the offset does not leave a second ridge.
      const d=upper*band(y,1.515,.035)+nape*band(y,1.481,.034)+
        base*band(y,1.445,.039)+back*band(y,1.395,y<1.395?.05+.0038*slope:.05)
      // Each shoulder blade has its own projection away from the spine.
      const wing=smooth(.016,.091,x)*smooth(.18,.112,x)*smooth(-.018,-.069,z)*
        smooth(1.272,1.38,y)*smooth(1.49,1.436,y)
      p[i+2]-=.001*(w*d+blade*wing)
    }
  }
}

// Face presets can change the head's seat without overwriting the body's
// landmark offsets. Length is in mm, width in percent of the local span.
export const neckFitControls=[
  {id:'length',label:'Neck length',min:-32,max:20,unit:'mm'},
  {id:'width',label:'Neck width',min:-18,max:18,unit:'%'}
]

export function checkNeckFit(fit){
  if(fit===undefined)return
  if(!fit||typeof fit!=='object'||Array.isArray(fit)||Object.entries(fit).some(([key,v])=>
    !Number.isFinite(v)||!neckFitControls.some(({id,min,max})=>key===id&&v>=min&&v<=max)))
    throw Error('Invalid face neck fit')
}
