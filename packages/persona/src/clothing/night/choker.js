import {neckline,cord,cordSides,tau} from './choker-fit.js'
import {adaptiveCords} from './choker-preview.js'

const pairs=24,steps=32
export function preparePreview(mesh){
  adaptiveCords(mesh,pairs*steps,steps/4,cordSides)
}

export const clearance=.0004
export const regions={
  whole:{name:'Looped cord',fabric:'rib',color:'#100a0a',fit:{height:50,thickness:1.58,clearance:0},
    material:{roughness:.65,weaveNormalStrength:.04,weaveContrast:.015}}
}

// Two rows of scalloped diamonds. The strands swap depth at each eye,
// including at the central join, so the openings survive in silhouette.
export function cut(b,body,frame,item){
  const {ring}=neckline(body,frame)
  const fit=item.regions.whole.fit
  const r=fit.thickness*.0005
  const span=.00225+.38*(r-.00075)
  const level=a=>.013+(fit.height-50)*.00023-.010*Math.cos(a)
  // Span several skin triangles with each tangent so the two sides
  // of a crossing share a smooth, outward-facing support normal.
  const normals=Array.from({length:pairs*steps},(_,i)=>{
    const a=tau*i/(pairs*steps),y=level(a)
    const across=ring(a+.065,y,0).sub(ring(a-.065,y,0))
    const along=ring(a,y+.005,0).sub(ring(a,y-.005,0))
    return across.cross(along).normalize()
  })
  for(const row of [-1,1])for(const strand of [-1,1]){
    const line=Array.from({length:pairs*steps},(_,i)=>{
      const t=i*tau/steps,a=(t+.045*Math.sin(5*t/pairs))/pairs
      const y=level(a)
      const turn=Math.cos(t)
      const loop=span*(1.067*row+strand*Math.sin(t)/(1+.16*turn*turn))*(1+.026*Math.sin(17*a))
      const twist=Math.tanh(1.65*(Math.cos(2*t)-.16))
      const depth=r*(2.34+1.28*strand*twist)
      return ring(a,y+loop,0).addScaledVector(normals[i],clearance+fit.clearance*.001+depth)
    })
    cord(b,'whole',line,r)
  }
}
