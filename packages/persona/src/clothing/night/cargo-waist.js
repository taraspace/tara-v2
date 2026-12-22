import {Vector3,Quaternion} from 'three'
import {bell,smooth} from '../sand-finish.js'

const {PI,sin,cos}=Math

// A common crease centre for the rolled surface and its local occlusion.
export function trouserBreak(h,side,out,t,sign){
  const face=smooth((side+.13)/.95)
  return h-1014+face*(21+4*sign*out+19*side)+1.48*sin(3*t+sign)
}

// The waistband slopes down at the fly. Both the jeans and the separate
// belt follow this same curved surface, including when the hips are edited.
export function cargoWaist(b,body,frame){
  const hip=body.jointNames.indexOf('thigh_l')*3
  const mm=(b.waist-frame.joints[hip+1])/186
  const p=frame.positions
  let side=0,back=0,front=0
  for(let i=0;i<p.length;i+=3){
    const h=(b.waist-p[i+1])/mm,x=Math.abs(p[i])/mm
    if(h<130||h>226||x>260)continue
    side=Math.max(side,x)
    front=Math.max(front,p[i+2]/mm)
    back=Math.max(back,-p[i+2]/mm)
  }
  const width=side?side/171:1
  const rise=(t,d=0)=>112+36*Math.cos(t)+d
  function surface(t,d=0,lift=0){
    const h=rise(t,d)
    const x=Math.sin(t),z=Math.cos(t),r=x*x
    const w=width*(1-.03*Math.max(z,0)*smooth((222-h)/75))*(125+.26*h+5*smooth((h-93)/49)-.17*Math.max(h-157,0))
    const center=31-18*smooth((h-61)/114)
    const depth=z>0?126-.043*h+(front-116)+42*smooth((h-161)/100)*r
      :49+66*smooth((h-45)/164)+(back-107)
    const round=1+(z>0 ? .26 : .41)*r+(z>0 ? .46 : .09)*r*r
    // The upper facing rolls in around the high hip. Take up more
    // fullness at the back darts than over the buckle and front loops.
    const highHip=smooth((.65-z)/.81)
    const rear=smooth((.06-z)/.54)*(1-.85*smooth((-.84-z)/.145))
    lift-=highHip*((1.92+1.34*rear)*smooth((30-d)/36)+(3.46+4.38*rear)*smooth((5-d)/33))
    return new Vector3(x*(w+lift)*mm,b.waist-h*mm,(center+z*((depth-(z>0?center:-center))*round+lift))*mm)
  }
  Object.assign(surface,{rise,mm,width})
  const {point}=trouser(b,body,frame,surface,0,100)
  // Project the loose belt tails onto the front of the default trousers.
  surface.front=(x,y)=>{
    const sign=x>=0?1:-1,h=(b.waist-y)/mm
    let left=0,right=1,p
    for(let i=0;i<12;i++){
      const u=(left+right)*.5
      p=point(sign,u,h)
      if(sign*(p.x-x)<0)left=u
      else right=u
    }
    return p.z
  }
  surface.legs=(ease,length)=>trouser(b,body,frame,surface,ease,length)
  return surface
}

// Measure the leg along the skeleton, allowing a trouser break over a shoe.
// u traces one continuous leg, from inner seam across front, over the side
// at 1, back to the inner seam at 2. Heights are pattern mm below the waist.
function trouser(b,body,frame,waist,ease,length){
  const {mm,width,rise}=waist
  const joint=name=>frame.joints[body.jointNames.indexOf(name)*3+1]
  const knee=(b.waist-joint('calf_l'))/mm
  const ankle=(b.waist-joint('foot_l'))/mm
  const scale=(ankle-knee)/400,lower=(knee-332)/288
  const height=h=>h<=332?h:h<620?332+(h-332)*lower:knee+(h-620)*scale
  // A turned cuff settles over the instep, hanging almost level behind
  // the ankle. A raised front arc clears the laces without widening the rim.
  const hem=u=>1079-53*Math.max(0,(sin(u*PI)+.13)/1.13)**1.18+(length<=100?1.35:.24)*(length-100)
  function point(sign,u,h,lift=0){
    const t=u*PI,side=sin(t),out=-cos(t),a=t/2
    // Keep the front fork broad almost to the base of the fly. The
    // back eases more gradually from the seat into two loose thighs.
    const leg=smooth((h-233-54*bell(u/.30))/(128-54*bell(u/.30)))
    const waistPoint=h<361&&waist(sign*a,h-rise(a),lift)
    if(h<165)return waistPoint
    // Keep the hip clear of a belt tail and the cuff clear of the shoe.
    // The spare length bunches above the instep once the rim rests on it.
    const belt=smooth((side-.23)/.51)
    const expansion=ease*smooth((h-321-266*belt)/(280-135*belt))*(ease<0?1-smooth((h-800)/115):1)
    // Denim breaks unevenly across the shins. Each broad compression
    // fold pinches shut on the opposite side of the seam.
    const away=smooth((h-361)/57)
    const bias=sign*8+out*(47-9*side-9*sign)+7*side+7*sin(t*3+sign)
    const crease=h+bias
    const notch=h+out*(22+sign*5)+13*side+4*sin(3*t+sign)
    const stacking=9*bell((crease-871)/53)-9*bell((crease-912)/23)
      -4*bell((notch-949)/26)+7*bell((notch-977)/43)
    const flute=sin(5*t+.008*h+sign)+.42*sin(7*t-.012*h)+.32*cos(9*t+.006*h)
    // A slash pocket pulls the front of the leg up and out. Compression
    // forms a long diagonal ridge, pinched on the opposite side of the knee.
    const bend=h+out*(139-39*sign)-side*(32+14*sign)
    const bend2=h-out*(102-15*sign)+12*side
    const creaseKnee=side*side*((10-sign)*bell((bend-628)/26)-6*bell((bend-665)/19)
      +4*bell((bend2-763)/29)-3*bell((bend2-799)/28))
    const dart=(.58+sign*.04)+.097*sin(h*.009+sign)
    const tuck=bell((h-623)/205)*(7*bell((u-dart)/.081)-5*bell((u-dart-.095)/.043))
    const kneeFold=4*bell((h+sign*46*side+52*out-810)/27)-5*bell((h+sign*46*side+52*out-837)/27)
    // Pinch ahead of the outseam as the leg breaks over the shoe. This
    // pulls the vertical grain sideways, deeper at the side of the leg.
    const bite=u-.851+.018*Math.sin((h-805)*.031+sign)
    const selvedge=(4.2*bell((bite+.041)/.038)-6.5*bell(bite/.029))*bell((h-872)/113)
    const relief=expansion+stacking+flute*(1.6+.92*bell((h-795)/199))*away+tuck+selvedge
      +(creaseKnee+kneeFold)*(.54+.46*smooth(side/.66))
    const outer=183-12*smooth((h-389)/302)+2*sin(.012*h)*away+8*smooth((h-780)/111)
    const inner=away*(6+15*bell((h-642)/134)+15*bell((h-817)/110)+29*smooth((h-846)/96))
    const stretch=1+(width-1)*(1-.55*away)
    const widthOffset=Math.min(relief,inner*.58+95*(out+1))*smooth((out+1)*.79+away)
    let x=(inner+(outer-inner)*(.5+.5*out))*stretch+out*(widthOffset+lift)
    const center=12+5*smooth((h-180)/185)-23*smooth((h-417)/334)+6*smooth((h-781)/192)
    const front=132-38*smooth((h-432)/377)+24*smooth((h-895)/143)
    const back=-118+24*smooth((h-251)/276)+4*smooth((h-588)/212)+12*smooth((h-814)/190)-13*bell((h-920)/68)
    let z=center+side*((side>0?front-center:center-back)*(1+.24*out*out)+relief+lift)
    let drop=0
    if(h>907){
      // A deep trouser break runs from the sole-side seam across the
      // instep, with separate soft rolls above and below the compressed fold.
      const face=smooth((side+.13)/.95)
      const line=trouserBreak(h,side,out,t,sign)
      const stack=smooth((h-912)/66)
      const roll=(9+Math.max(0,length-100))*bell((line+23)/25)-30*bell(line/8.5)+9*bell((line-19)/17)
      const taper=smooth((h-992)/Math.max(32,hem(u)-989))
      const envelope=1-.30*taper
      const puff=roll*(.23+.77*face)*(1-taper)
      const pinch=bell((h-925-out*17+sign*6)/26)*out*out
      const slouch=bell((h-980+out*8)/30)*out*out
      const toe=sin(t)*(.36+out*out*.21)
      const radius=83*envelope+expansion*(.78*smooth((out+.93)/1.12))+lift
      const horizontal=radius+puff*.19+flute*(2.3-1.8*taper)-14*pinch+(out>0?9:1)*slouch+selvedge
      const cuffX=(99-5*taper+out*horizontal+toe*5)*stretch
      // The rear stacks against the heel. Return the lowest part of
      // the hem towards the leather and keep the inner ankle free.
      const heel=92-7*taper-14*smooth((h-999)/46)
      const cuffZ=side*((side>0?102+5*taper:heel)*(1+.21*out*out)
        +puff+flute*(3-1.8*taper)+expansion+lift
        +7*bell((h+sign*14*out+35*side-946)/35)*(1-face)
        -9*bell((h-35*side+28*out-998)/20)*(1-face))
      // Inside the arch the tied laces hold the cloth off the leather.
      const laces=13*face*bell((h-978)/24)*bell((out+.36)/.44)
      x+=stack*(cuffX-x)
      z+=stack*(cuffZ+laces-z)+2.6*bell((h-978)/32)*out
      drop=face*(6.4*bell((line+9)/8)-2.35*bell((line-10)/8))
        +taper*(sign*1.8*bell((side+.74)/.32)+1.88*sin(4*t+sign)
          -4*bell((side+.56)/.35)-5*smooth((-side-.7)/.26))
    }
    const v=new Vector3(sign*mm*x,b.waist-mm*(height(h)+drop),mm*z)
    // The centre rise curves back under the body as the flat hips become
    // two tubes. Keep the waistband smooth where the belt rests.
    if(waistPoint){
      const saddle=bell(Math.min(u,2-u)/.27)
      waistPoint.z+=mm*saddle*bell((h-267)/49)*(u<1?6:5)
      v.lerp(waistPoint,1-leg)
    }
    if(h>165&&h<423){
      const pull=h+36*smooth(x/158)+sign*6*sin(t)+6*cos(3*t+sign)
      const wrinkle=6*bell((pull-238)/10)-2*bell((pull-251)/6)
        +7*bell((pull-271)/10)-4*bell((pull-285)/7)
        +7*bell((pull-309)/12)-4*bell((pull-327)/8)+6*bell((pull-356)/13)
      const reach=smooth((h-165)/33)*smooth((413-h)/87)
      const zipper=bell((u-.177)/.128)
      const pullback=h-23*sin(4*u+sign*.32)
      const stress=bell((pullback-247)/7)-.79*bell((pullback-258)/6)
        +1.12*bell((h+81*u-312)/7)-.83*bell((h+81*u-326)/9)
      // Shorter creases trapped between the dart and outer seam.
      const line=h-135*(u-.64)
      const scuff=(3.8*bell((line-273)/8)-2.9*bell((line-282)/9)
        +4.2*bell((line-317)/10)-3*bell((line-328)/7))*bell((u-.632)/.113)
      v.x+=mm*sign*scuff*reach
      v.z+=mm*reach*(wrinkle*side*side*(u<1?1:-.44)+zipper*stress*4.3)
      v.x+=mm*sign*reach*(wrinkle*.15+.95*sin(h*.142+sign))*Math.max(0,out)
    }
    return v
  }
  return {point,hem}
}


// Use the same leg motion for trousers and hanging belt ends. start/end
// are offsets into the flat XYZ position buffer, with end exclusive.
export function poseSide(cut,ref,frame,body,positions,side,start,end){
  const p=new Vector3(),bound=new Vector3(),rotation=new Quaternion()
  const size=(ref.stature||169)/169
  const joint=name=>body.jointNames.indexOf(name+'_'+side)
  const foot=joint('foot'),knee=joint('calf'),thigh=joint('thigh'),twist=joint('calf_twist_01')
  const delta=i=>new Quaternion().fromArray(frame.rotations,i*4)
    .multiply(new Quaternion().fromArray(ref.rotations,i*4).invert())
  const upper=delta(thigh),lower=delta(knee),collar=delta(twist<0?knee:twist),sole=delta(foot)
  // A bent knee needs an arc both above and below its pivot. Turning
  // only the thigh pushes the back of loose trousers into the calf.
  const bend=smooth((upper.angleTo(lower)-.14)/1.27)
  const span=.067+.092*bend
  const oldKnee=new Vector3().fromArray(ref.joints,knee*3)
  const newKnee=new Vector3().fromArray(frame.joints,knee*3)
  const oldAnkle=new Vector3().fromArray(ref.joints,foot*3)
  const newAnkle=new Vector3().fromArray(frame.joints,foot*3)
  const shinSpan=Math.max(.06,(oldKnee.y-oldAnkle.y)/size-span-.12)
  for(let i=start;i<end;i+=3){
    const above=(cut.positions[i+1]-oldKnee.y)/size
    if(above>.228)continue
    p.fromArray(cut.positions,i)
    const weight=smooth((.228-above)/.116)
    if(above>-span){
      const t=Math.min(1,.5+.5*above/span)
      // On a bent leg, distribute the back-of-knee compression across
      // the fold. A cubic ease alone can turn a deep pleat inside out.
      const rear=bend*smooth(((oldKnee.z-p.z)/size-.032)/.058)
      const ramp=t<.18?t*t/.36:t>.82?.82-(1-t)**2/.36:t-.09
      const eased=smooth(t)
      rotation.copy(lower).slerp(upper,eased+rear*(ramp/.82-eased))
      p.sub(oldKnee).applyQuaternion(rotation).add(newKnee)
    }else{
      p.sub(oldAnkle)
      const turn=smooth((p.y/size+.062)/.148)*(1-smooth((p.z/size-.052)/.094))
      rotation.copy(sole).slerp(collar,turn).slerp(lower,smooth((p.y/size-.12)/shinSpan))
      p.applyQuaternion(rotation).add(newAnkle)
    }
    bound.fromArray(positions,i).lerp(p,weight).toArray(positions,i)
  }
}
