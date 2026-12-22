import {BufferAttribute,BufferGeometry,DynamicDrawUsage,Group,Mesh} from 'three'
import {clamp,smooth} from '../math/mesh.js'

// Sculpt in units of head height, from chin to crown. Transverse sections
// are [height, half width, brow/cheek plane, occiput]. Use polar latitude
// for interpolation so the ends close with horizontal tangent planes.
const latitude=y=>Math.acos(clamp(1-2*y,-1,1))
const profiles=[
  [0,0,.294,.294],[.012,.048,.338,.184],[.048,.123,.352,.035],
  [.105,.209,.376,-.148],[.136,.238,.385,-.202],[.16,.259,.395,-.227],[.195,.282,.4,-.243],
  [.225,.301,.398,-.26],[.3,.33,.375,-.338],[.41,.358,.362,-.402],
  [.5,.373,.418,-.43],[.59,.38,.431,-.438],[.7,.374,.416,-.424],
  [.8,.343,.37,-.383],[.9,.271,.285,-.302],[.97,.174,.173,-.198],[1,0,0,0]
].map(([y,w,f,b])=>[latitude(y),w,(f+b)/2,(f-b)/2])
function section(y){
  const t=latitude(y)
  let i=0
  while(i<profiles.length-2&&t>profiles[i+1][0])i++
  const a=profiles[i-1],b=profiles[i],c=profiles[i+1],d=profiles[i+2]
  const span=c[0]-b[0],u=(t-b[0])/span,v=1-u
  function interpolate(k){
    const m=a?span*(c[k]-a[k])/(c[0]-a[0]):k===2?0:c[k]-b[k]
    const n=d?span*(d[k]-b[k])/(d[0]-b[0]):k===2?0:c[k]-b[k]
    return b[k]*v*v*(1+2*u)+c[k]*u*u*(1+2*v)+u*v*(v*m-u*n)
  }
  return {width:interpolate(1),center:interpolate(2),radius:interpolate(3)}
}
const bell=x=>Math.exp(-x*x)
const jawWeight=y=>1-smooth(.09,.24,y)
// The hyoid and throat follow only a fraction of jaw opening.
const hingeWeight=z=>smooth(.102,.294,z)

// The overlays use the same analytic surface as the mesh, including the
// moving jaw and lip volume. Relief fades out before the side seam.
function front(x,y,c,ring,smile,pucker){
  const base=ring.center+c*ring.radius
  if(y>.84||y<.015||c<=0)return base
  const u=Math.abs(x)
  const orbit=-.017*bell((u-.21)/.156)*bell((y-.46)/.114)
  const temple=-.048*bell((u-.296)/.105)*bell((y-.542)/.116)
  // The inner canthus sits behind the bridge. Flatten the aperture
  // toward the temple to preserve its foreshortening in profile.
  const canthus=-.022*bell((u-.107)/.105)*bell((y-.445)/.126)
  // Carry the brow toward the forehead while keeping the central
  // bridge full enough to occlude the far eye from a high angle.
  const brow=-.053*bell((u-.189)/.184)*bell((y-.579)/.089)*smooth(.375,.522,y)
  const glabella=.035*bell((u-.078)/.085)*bell((y-.601)/.085)
  // Round the orbit in depth as well as width so the iris presents
  // a vertical oval in profile, including beneath partially closed lids.
  const lid=-.029*bell((u-.154)/.13)*(bell((y-.343)/.057)+.71*bell((y-.49)/.059))
  const sphere=.016*bell((u-.21)/.077)*bell((y-.415)/.084)
  const socket=(canthus+brow+glabella+lid+sphere)*smooth(.014,.082,u)*smooth(.16,.3,y)
  const bridge=.052*bell((y-.368)/.109)*bell(x/.074)
  const tip=.061*bell((y-.281)/.044)*bell(x/.064)
  const philtrum=.016*bell((y-.208)/.041)*bell(x/.095)
  const lipY=y-.157-.008*smile*smooth(0,.059,u)
  // Let the lip crease turn away at the dimples. A deep
  // transverse notch under the lips reads as a frown from below.
  const lip=(.019+.018*pucker)*bell(lipY/.024)*bell(x/.12)
  const corner=-.017*bell((u-.154)/.093)*bell((y-.161)/.106)*smooth(.035,.168,u)
  const cheek=(.012+.009*smile)*bell((u-.177)/.109)*bell((y-.275)/.08)
  // Taper the temple gradually into the cranium. Ending this transition
  // just above the eyebrow makes a corner in three-quarter view.
  return base+(orbit+temple+socket+bridge+tip+philtrum+lip+corner+cheek)*smooth(0,.55,c)*smooth(.015,.074,y)*smooth(.84,.615,y)
}

// One vertex at each pole, shared vertices along every parallel. No
// duplicated meridian, so vertex normals stay continuous on the profile.
function loft(segments,steps){
  const geometry=new BufferGeometry(),indices=[]
  const count=segments*(steps-1)+2
  geometry.setAttribute('position',new BufferAttribute(new Float32Array(3*count),3))
  for(let i=0;i<segments;i++){
    const j=(i+1)%segments
    indices.push(0,1+j,1+i)
    let r=1
    for(;r+segments<count-1;r+=segments){
      indices.push(r+i,r+j,r+i+segments,r+j,r+j+segments,r+i+segments)
    }
    indices.push(r+i,r+j,count-1)
  }
  geometry.setIndex(indices)
  return geometry
}

function earGeometry(){
  const columns=56,rows=44,geometry=loft(columns,rows)
  const p=geometry.attributes.position
  const ear=new BufferAttribute(new Float32Array(3*p.count),3)
  geometry.setAttribute('ear',ear)
  for(let j=0,index=0;j<=rows;j++){
    const v=-Math.cos(Math.PI*j/rows),r=Math.sin(Math.PI*j/rows)
    for(let i=0;i<(j===0||j===rows?1:columns);i++){
      const t=-i*Math.PI*2/columns,u=r*Math.sin(t),side=r*Math.cos(t)
      const d=Math.sqrt(u*u+v*v)
      // Fade both ridges before the soft lobe. Carry its width on the
      // rear edge instead, so the helix never ends in a hard shelf.
      const rim=.016*bell((d-.79)/.108)*smooth(-.45,.145,v)
      const fold=.012*bell((d-.49)/.132)*smooth(-.55,.43,v-u)*smooth(-.5,.05,v)
      const bowl=.026*bell((u-.12)/.49)*bell((v+.03)/.59)
      const out=.0345*side+(rim+fold-bowl)*smooth(0,.45,side)
      const along=u*.084*(1+.251*v)
      ear.setXYZ(index,u,v,side)
      const crest=smooth(.35,1,v)
      const flare=.013*bell((v+.47)/.38)*smooth(.03,.81,-u)
      const lobe=(.0068+.001*v-.028*smooth(.26,.88,-v))*r*r-.004*smooth(.64,1,-v)
      const round=.003*side*smooth(.16,.89,-v)
      const forward=.004*bell((v+.66)/.28)*smooth(.15,.7,side)
      // Roll the upper root into the temple and extend only the inner
      // face of the lower ear into the jaw, leaving the lobe free.
      const root=.034*smooth(.32,.69,u)+.009*smooth(.12,.65,v)*smooth(0,.48,u)
      const seat=.015*smooth(.1,.63,-v)*smooth(.16,.8,-side)
      p.setXYZ(index++,
        .3445+.87*out-.49*along+.023*v+lobe-.005*crest-.009*smooth(.7,1,v)-root+flare-seat+round,
        .3365+.121*v+.016*crest+.0085*r*r,
        -.075+.49*out+.87*along-.036*v+.011*crest+.017*smooth(.45,1,-v)+forward)
    }
  }
  geometry.computeVertexNormals()
  return geometry
}

export function createAnimeSurface(material){
  const group=new Group(),segments=144,rows=144
  group.name='Anime head'
  const geometry=loft(segments,rows),head=new Mesh(geometry,material)
  const fullIndex=geometry.index
  geometry.attributes.position.setUsage(DynamicDrawUsage)
  head.name='Anime face'
  group.add(head)
  const ears=earGeometry()
  for(const sign of [-1,1]){
    const ear=new Mesh(ears,material)
    ear.name=sign>0?'Left ear':'Right ear'
    ear.scale.x=sign;group.add(ear)
  }

  const rings=Array.from({length:rows+1},(_,j)=>{
    const y=.5-.5*Math.cos(Math.PI*j/rows)
    return {y,...section(y)}
  })
  let jaw,smile,pucker
  function neutralDepth(x,y){
    const ring=section(y),s=ring.width?x/ring.width:0
    return front(x,y,Math.sqrt(Math.max(0,1-s*s)),ring,smile,pucker)
  }
  function depth(x,y){
    // Invert the strictly increasing jaw deformation at the queried y.
    let h=y
    if(jaw&&y<.24){
      let lo=Math.max(0,y),hi=Math.min(.24,y+.09*jaw)
      for(let i=0;i<16;i++){
        h=(lo+hi)*.5
        // The inner mouth is entirely in front of the hinge.
        const hinge=Math.abs(x)<.1&&y>.045?1:hingeWeight(neutralDepth(x,h))
        if(h-.09*jaw*jawWeight(h)*hinge<y)lo=h
        else hi=h
      }
    }
    return neutralDepth(x,h)
  }
  function update(channels={}){
    const j=clamp(channels.jawOpen??0,0,1),s=clamp(channels.smile??0,0,1),p=clamp(channels.pucker??0,0,1)
    if(j===jaw&&s===smile&&p===pucker)return
    const first=jaw==null,onlyJaw=s===smile&&p===pucker
    jaw=j;smile=s;pucker=p
    const positions=geometry.attributes.position
    let index=0
    for(let r=0;r<=rows;r++){
      const ring=rings[r],{y,width}=ring
      if(!first&&y>(onlyJaw ? .24 : .58))break
      const opening=.09*jaw*jawWeight(y)
      for(let i=0;i<(r===0||r===rows?1:segments);i++){
        const angle=i*2*Math.PI/segments,x=width*Math.sin(angle)
        const z=onlyJaw?positions.getZ(index):front(x,y,Math.cos(angle),ring,smile,pucker)
        // Fade out toward the hinge under the ear; keep the rear skull fixed.
        const height=y-opening*hingeWeight(z)
        positions.setXYZ(index++,x,height,z)
      }
    }
    positions.needsUpdate=true
    // At the socket, the clip vertices interpolate both sides of a
    // moving triangle. Always compute their normals on the full shell.
    const displayed=geometry.index
    geometry.index=fullIndex
    geometry.computeVertexNormals()
    geometry.index=displayed
    geometry.computeBoundingSphere()
  }
  update()
  return {group,head,depth,update,dispose(){group.removeFromParent();geometry.dispose();ears.dispose()}}
}
