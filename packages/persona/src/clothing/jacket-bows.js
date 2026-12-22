import {Vector3} from 'three'

const {PI,sin,cos}=Math
const bell=t=>sin(PI*t)

// Ribbons have a front face, return face, narrow selvedges and cut ends.
// Stripes occupy bands of the actual folded surface. There are no floating
// decals to drift when the torso deforms. UV distance follows the tape.
function tape(b,kind,steps,at,width,accent,thickness,cap=true,face=1){
  const cuts=accent==='both'?[-1,-.86,-.55,-.28,0,.28,.55,.86,1]
    :accent==='low'?[-1,-.88,-.53,-.24,.1,.48,.84,1]
    :accent==='high'?[-1,-.84,-.48,-.1,.24,.53,.88,1]
    :[-1,-.85,-.46,0,.46,.85,1]
  const rows=[]
  for(let i=0;i<=steps;i++)rows.push(cuts.map(v=>at(i/steps,v)))
  const last=cuts.length-1,offset=thickness/2
  const stripe=j=>(j===1&&(accent==='both'||accent==='low'))||
    (j===last-2&&(accent==='both'||accent==='high'))
  let length=0,prev
  for(let i=0;i<=steps;i++){
    const row=rows[i],front=[],back=[]
    const lo=rows[i===0&&!cap?steps-1:Math.max(0,i-1)],hi=rows[i===steps&&!cap?1:Math.min(steps,i+1)]
    if(i)length+=row[last>>1].distanceTo(lo[last>>1])
    for(let j=0;j<=last;j++){
      const q=row[j]
      const along=hi[j].clone().sub(lo[j])
      const across=row[Math.min(last,j+1)].clone().sub(row[Math.max(0,j-1)])
      const n=along.cross(across).normalize().multiplyScalar(offset)
      front.push(q.clone().add(n));back.push(q.clone().sub(n))
    }
    // A longitudinal colour boundary gets two coincident rows so the UVs
    // and material indices remain valid when extracted as separate meshes.
    const ids=(points,reverse)=>{
      const pairs=[]
      let prevID
      for(let j=0;j<last;j++){
        // Binding sits on the outside of each folded loop, leaving the
        // inside dark when seen end-on.
        const bound=(face===-1)===reverse
        const region=bound&&stripe(j)?'trim':kind
        const add=k=>b.vertex(region,points[k],length,(cuts[k]+1)*width*.5)
        const start=j&&(!bound||stripe(j)===stripe(j-1))?prevID:add(j)
        prevID=add(j+1)
        pairs.push(reverse?[prevID,start]:[start,prevID])
      }
      return pairs
    }
    const outer=ids(front,false),inner=ids(back,true)
    const sides=[[back[0],front[0]],[front[last],back[last]]].map(pair=>
      pair.map((p,i)=>b.vertex(kind,p,length,i*thickness)))
    const bands=[...outer,...inner,...sides]
    if(prev)bands.forEach(([a,c],j)=>b.quad(prev[j][0],a,c,prev[j][1]))
    if(cap&&(i===0||i===steps))for(let j=0;j<last;j++){
      const region=stripe(j)?'trim':kind
      const end=[front[j],front[j+1],back[j+1],back[j]].map((p,k)=>
        b.vertex(region,p,(cuts[k===1||k===2?j+1:j]+1)*width*.5,k<2?0:thickness))
      if(i===steps)end.reverse()
      b.quad(...end)
    }
    prev=bands
  }
}

function tie(b,back,fit){
  const kind=back?'backTie':'bow',side=back?-1:1
  const unit=.001*b.scale,mm=unit*(fit.scale??100)/100
  const cx=back?0:35*unit
  const cy=back?(b.hem?.(0,true)??b.waist+21*unit)+40*unit:b.waist+277*unit
  const z=(x,y)=>b.surface(x,y,back)
  // Bridge from the lapel to the folded tips. Preserve an open centre in
  // each return loop even when the jacket surface curves away at a shoulder.
  const anchor=z(cx,cy)
  const place=(x,y,d,bridge=false)=>{
    x=cx+x*mm;y=cy+y*mm
    const surface=z(x,y)
    const base=bridge&&!back?Math.max(surface-.002,anchor+.46*(cy-y)-.1*(x-cx)):surface
    return new Vector3(x,y,base+side*((back?1.5:12)*unit+d*mm))
  }
  for(const s of [-1,1]){
    if(back){
      // The narrow waist stay disappears into each shaping seam.
      tape(b,kind,15,(t,v)=>{
        const x=s*(2+83*t)*unit,y=cy+unit*(10*t+v*(4.1+3.3*t))
        return new Vector3(x,y,z(x,y)-unit*(3.7+2.1*bell(t)-1.35*v*v))
      },14.8*unit,null,1.55*unit)
    }
    const high=s>0
    tape(b,kind,28,(t,v)=>{
      const spread=bell(t),curl=sin(2*PI*t),width=back?6.1+2.5*spread:6.2+7.8*spread
      const w=width*v
      if(back){
        const tilt=.98-.27*curl
        return place(s*(3.2+(high?50:48)*spread)+s*.16*w,
          -(high?14:16)*spread+11.1*curl+w*cos(tilt),
          12.5+4.2*spread+2.9*curl-w*sin(tilt)-1.05*v*v)
      }
      const theta=.61-.72*curl
      const rise=high?11:-22
      const x=s*(4+(high?60:59)*spread)-s*w*(rise/62)*cos(theta)
      const y=rise*spread+10.3*curl+w*cos(theta)
      const d=15+7*spread+7.8*curl-w*sin(theta)-2.2*v*v
      return place(x,y,d,true)
    },(back?17:28)*mm,back?null:'both',1.65*mm,true,s)
    // The two tips are bias-cut. Their inside edges carry ivory grosgrain.
    tape(b,kind,23,(t,v)=>{
      const open=1-(1-t)**5,w=v*(back?4.2+2.2*open:5.8+6.2*open)
      const twist=.16+.28*sin(1.6*PI*t+s*.65)
      const run=back?5+12*open+13*t:high?6+54*t+4*bell(t):6+19*t+3*bell(t)
      const fall=back?high?96:103:high?139:165
      const x=s*run+w*cos(twist)
      const y=-3-fall*t+s*w*((back?.11:.4)*(1-t)+(back?.18:.62)*t**5)
      const d=back?6.5+11*t+2*t*t:7.8+6.5*bell(t)-2.8*t+2.8*sin(t*3*PI)
      const p=place(x,y,d+w*sin(twist)+1.6*(1-v*v))
      // Continue over the flared waistband when the jacket is lengthened.
      if(back)p.z-=Math.max(0,b.waist-p.y)*.21
      return p
    },(back?12.8:24)*mm,back?null:high?'low':'high',1.4*mm)
  }
  // A diagonal wrap hides the joins of all four strips. Its longitudinal
  // ridges stay parallel to the light binding around the knot.
  tape(b,kind,24,(t,v)=>{
    const a=(t-.25)*2*PI
    const radius=(back?10.4:12.2)+.84*cos(PI*v)+.55*cos(3*PI*v)
    const x=(back?7.2:11.5)*v-(back?.75:3.4)*cos(a)
    const y=radius*cos(a)+(back?.9:3.5)*v
    return place(x,y,(back?13.4:16.6)+radius*sin(a),true)
  },(back?14.4:23)*mm,back?null:'low',1.25*mm,false)
}

export function jacketBows(builder,body,frame,item){
  tie(builder,false,item.regions.bow.fit)
  tie(builder,true,item.regions.backTie.fit)
}
