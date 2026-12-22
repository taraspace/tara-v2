// Motion addresses articulated joints by name. Geometry and local axes come
// from the loaded body, so the same graph works in the editor and workers.
const chains=[],pins=[],source=[['root',''],['pelvis','root']]
const depth=new Map([['pelvis',0]])
function branch(parent,...names){
  chains.push(names)
  for(const name of names){
    source.push([name,parent])
    depth.set(name,depth.get(parent)+1)
    parent=name
  }
  return names
}

chains.push(['root'])
branch('pelvis','spine_01','spine_02','spine_03','spine_04','spine_05')
branch('spine_05','neck_01','neck_02')
branch('neck_02','head')

const hinges={},stiffness={pelvis:.8}
for(const side of ['_l','_r']){
  const limb=(parent,...names)=>branch(parent,...names.map(n=>n+side))
  const leg=limb('pelvis','thigh','calf','foot','ball')
  limb('spine_05','clavicle')
  const arm=limb('clavicle'+side,'upperarm','lowerarm','hand')
  pins.push(leg,arm)
  // In the local axes negative Z folds the knee back and elbow forward.
  hinges['calf'+side]=-35
  hinges['lowerarm'+side]=-45
  stiffness['clavicle'+side]=.45
  for(const digit of ['thumb','index','middle','ring','pinky']){
    let base='hand'+side
    if(digit!=='thumb')base=limb(base,digit+'_metacarpal')[0]
    limb(base,digit+'_01',digit+'_02',digit+'_03')
  }
}

// Constraints propagate toward the pelvis. The reverse pass projects every
// child back onto its parent, so parents must follow children in this list.
const parents=new Map(source)
const active=new Set()
for(const pin of pins){
  for(let name=parents.get(pin.at(-1));name!=='root';name=parents.get(name))active.add(name)
}
const order=[...active].sort((a,b)=>depth.get(b)-depth.get(a))
export const profile={
  source,chains,pins,order,hinges,stiffness,
  mass:1,relaxation:1.3,maxAngle:20,subIterations:20,iterations:20
}
