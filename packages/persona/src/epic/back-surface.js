import {smooth} from '../math/mesh.js'

// Material offsets in the posterior half of the bind torso. A side outline
// measures the *deepest* point on each row. It cannot describe a hollow
// between the scapulae or the spine behind an overlaid arm.
export const backControls=[
  ['bladeRelief','Shoulder blade relief',7],
  ['spineRelief','Spinal groove',4],
  ['ribSweep','Lower rib taper',6],
  ['lumbarFill','Lumbar fullness',6]
]

export function backFrame(data,joints){
  const point=name=>data.jointNames.indexOf(name)*3
  const l=point('upperarm_l'),r=point('upperarm_r'),t=point('thigh_l')
  if(Math.min(l,r,t)<0||!joints)return
  const base=joints[t+1],height=.5*(joints[l+1]+joints[r+1])-base
  const radius=.5*Math.abs(joints[l]-joints[r]),center=.5*(joints[l]+joints[r])
  if(height>.18&&radius>.055)return {base,height,radius,center}
}

const bell=t=>Math.exp(-t*t)
export function backSurface(data,joints,positions,settings){
  const {bladeRelief=0,spineRelief=0,ribSweep=0,lumbarFill=0}=settings
  if(!(bladeRelief||spineRelief||ribSweep||lumbarFill)||!data.anchor)return
  const frame=backFrame(data,joints)
  if(!frame)return
  const {base,height,radius,center}=frame
  for(let i=0;i<positions.length;i+=3){
    const v=(positions[i+1]-base)/height
    if(v<.09||v>1.17)continue
    const u=Math.abs(positions[i]-center)/radius
    if(u>1)continue
    // The rest atlas keeps the anterior chest, arm and neck socket out of
    // the field even if a narrow frame brings them close to its boundary.
    const back=smooth(.176,.125,Math.abs(data.anchor[i]))*smooth(-.004,-.062,data.anchor[i+2])
    if(!back)continue
    const fade=smooth(.09,.24,v)*smooth(1.17,1.085,v)*smooth(1,.75,u)
    // Define each blade by recessing the medial plane near the shoulder,
    // preserving its crown. Its inner margin curves out towards the tip.
    const r=Math.hypot((u-.48)/.28,(v-1.015)/.225)
    const level=v-.81
    const inner=.30-1.28*level+3.5*level*level
    const margin=bell((u-inner)/.097)*bell(level/.102)
    const blade=bell((v-1.024)/.119)*bell(u/.204)+.79*margin-.09*bell(r)
    const spine=bell(u/.078)*bell((v-.407)/.211)
    // The rib cage and lumbar curve meet over a broad overlap. There is
    // no horizontal crease, and the sacrum is fixed at the lower end.
    const width=smooth(.74,.26,u)
    const rib=bell((v-.585)/.15)*width
    const lumbar=bell((v-.344)/.159)*width
    positions[i+2]+=.001*back*fade*(bladeRelief*blade+spineRelief*spine+ribSweep*rib-lumbarFill*lumbar)
  }
}
