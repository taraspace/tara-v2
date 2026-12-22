import {makeFit,basis} from '../skirt/fit.js'
import {sin,cos,min,max,abs,tau,clamp,smooth,mix,grid,finish,draw,release,mode,colors,tint,textile} from './core.js'

const columns=216,width=columns+1
// The broad bias-cut panels relax into soft flutes. Their curved hem carries a
// woven scalloped guard, two narrow cords and a turned-under binding.
const rows=[]
function mm(mm,h=0,t=0,value=1){rows.push({mm,h:h*.001,t,value})}
mm(0,0,0,.44);mm(.7,1);mm(2,1.8,.12,1.08);mm(4,1.4)
mm(6,1.1,.11);mm(7,1.3,.67);mm(8,1.1,.2);mm(10,1.2)
mm(24,2,0,.95);mm(35,1.7);mm(37,1,.18);mm(38,1.3,.49)
mm(39,1,.18);mm(40,1);mm(42,1.2);mm(44,0,0,.52)
for(let j=0;j<48;j++)rows.push({f:j/48,h:0,t:0,value:1})
mm(-63);mm(-48);mm(-43,.25,.1);mm(-42,.39,.47);mm(-40,.28,.105)
for(let i=0;i<=12;i++)rows.push({mm:-39+i*2.1,h:.0002,t:.028,value:.93,embroidery:i/12})
mm(-12,.33,.17);mm(-11,.4,.68);mm(-10,.35,.66);mm(-9,.21,.1)
mm(-7,.14);mm(-5,.21);mm(-4,.49,.15,1.2);mm(-2,.67,0,1);mm(-.1,0,0,.47)

export function createSatin(body){
  const bones=Object.fromEntries(body.jointNames.map((n,i)=>[n,i]))
  const fit=makeFit(body,bones,true),axes=basis()
  const geometry=grid(width,rows.length)
  const mat=textile('Satin jacquard',34,24,true)
  const mesh=draw('Fluted satin skirt',geometry,mat)
  const {position:p,color,uv,skinIndex:id,skinWeight:w}=geometry.attributes
  function update(m,look){
    mode(mat,look.shade)
    const {base,trim}=colors(look,'bottom')
    const length=clamp(.5+(look.bottomLength||0)*.005)*2-1
    const ease=clamp(.5+(look.bottomFit||0)*.005)*2-1
    const profile=fit.update(m,length,ease)
    const {span,scale}=profile
    for(let j=0;j<rows.length;j++){
      const row=rows[j],s=row.mm
      const t=row.f!==undefined?(.046*scale+row.f*(span-.109*scale))/span:s>0?s*.001*scale/span:s<0?1+s*.001*scale/span:0
      const lower=smooth(.07,.98,t),wrinkle=smooth(.05,.37,t)
      const spine=.84*(1-smooth(.015,.31,t)),leg=.84*smooth(.11,.72,t),calf=.74*smooth(.57,1,t)*smooth(-.94,.37,length)
      for(let i=0;i<=columns;i++){
        const k=j*width+i,a=tau*i/columns
        const sweep=.073*sin(3*a+2.15*t)+.032*cos(7*a-t)
        const theta=a+sweep*lower
        const phase=13*a+.84*sin(3*a-1.27*t)+.32*sin(5*a+2.88*t)
        const wave=.5+.5*cos(phase)
        const roll=clamp(.79*wave+.17*sin(7*a-1.5*t)+.14*cos(3*a+1.1*t)+.12)
        const fold=wrinkle*(.078+.91*lower)*(.08+.91*roll)
        const level=t+(.014*sin(3*a+.21)+.009*cos(6*a+.45)-.008*wave)*lower*lower*scale/span
        const r=fit.radial(level,theta,fold)+row.h*scale
        const {x,z,o}=profile.frame(level,axes)
        const dx=r*sin(theta),dz=r*cos(theta)
        p.setXYZ(k,o.x+x.x*dx+z.x*dz,o.y+x.y*dx+z.y*dz,o.z+x.z*dx+z.z*dz)
        const left=smooth(-.42,.42,sin(theta))
        const thigh=leg*(1-calf)
        // Four influences spread symmetrically at the front and rear seam.
        if(calf>0){
          id.setXYZW(k,bones.pelvis,bones.thigh_l,bones.thigh_r,left>.5?bones.calf_l:bones.calf_r)
          const ankle=leg*calf*abs(2*left-1)
          w.setXYZW(k,1-leg,(leg-ankle)*left,(leg-ankle)*(1-left),ankle)
        }else{
          id.setXYZW(k,bones.pelvis,bones.spine_03,bones.thigh_l,bones.thigh_r)
          w.setXYZW(k,1-spine-leg,spine,thigh*left,thigh*(1-left))
        }
        let tape=row.t
        if(row.embroidery!==undefined){
          const ribbon=.5+.34*sin(18*a+.42)
          const petal=.5-.34*sin(18*a+.42)
          tape+=.37*smooth(.13,.028,abs(row.embroidery-ribbon))+.15*smooth(.115,.03,abs(row.embroidery-petal))
        }
        const shade=1-lower*(1-roll)*.39+.09*wrinkle*cos(phase+.32)
        tint(color,k,base,trim,clamp(tape),row.value*shade)
        uv.setXY(k,i/columns,1-t)
      }
    }
    finish(geometry,width)
    return mesh
  }
  return {update,dispose(){release(mesh)}}
}
