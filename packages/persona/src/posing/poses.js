// Joint deltas in degrees about the fitted local axes. X runs down a limb,
// Y controls abduction and Z bends the elbow and knee in the DNA frames.
import {templates,templateRotations} from './templates.js'
const rad=Math.PI/180
export const poseIds=['a','t','relaxed','stride','squat','contrapposto','reach',...Object.keys(templates)]
import {prepareLegs} from './legs.js'
export function configure(data){
  const names=data.jointNames,legs=prepareLegs(data)
  const indices=Object.fromEntries(names.map((k,i)=>[k,9*i]))
  const compiled=new Map()
  for(const [id,template] of Object.entries(templates)){
    const rotations=Object.entries(templateRotations(template)).map(([name,xyz])=>{
      if(indices[name]===undefined||xyz.length!==3||!xyz.every(Number.isFinite))throw Error('Invalid pose channel '+name)
      return [indices[name]+3,xyz.map(v=>v*rad)]
    })
    compiled.set(id,{base:template.base,rotations})
  }
  return function angles(d,id,options,rest){
    const template=compiled.get(id),pose=template?.base??id
    d.fill(0)
    const scale=rad
    function set(name,x=0,y=0,z=0){
      const k=indices[name]+3
      d[k]=x*scale;d[k+1]=y*scale;d[k+2]=z*scale
    }
    function torso(yaw,roll,pitch){
      for(let i=1;i<=4;i++){
        set('spine_0'+i,[0,.14,.24,.62][i-1]*yaw,[.11,.19,.26,.44][i-1]*roll,
            [.25,.36,.2,.19][i-1]*pitch)
      }
    }
    if(pose==='stride'){
      set('pelvis',8,0,-1)
      torso(-16,1,-4)
      set('neck_01',3,0,2);set('head',5,0,2)
    }else if(pose==='squat'){
      set('pelvis',0,0,-19)
      torso(0,0,-11)
      set('neck_01',0,0,8);set('neck_02',0,0,6);set('head',0,0,10)
    }else if(pose==='contrapposto'){
      set('pelvis',-6,-5,0)
      torso(15,10,1)
      set('neck_01',-2,-4,0);set('head',-12,-4,-2)
    }
    for(const s of [1,-1]){
      const side=s===1?'_l':'_r'
      const arm=(clav,upper,elbow,hand=[0,0,0])=>{
        set('clavicle'+side,...clav);set('upperarm'+side,...upper)
        set('lowerarm'+side,0,0,elbow);set('hand'+side,...hand)
      }
      let finger=0
      if(pose==='t'){
        arm([0,-13,0],[0,-39.7,1.5],36.647)
        finger=-.88
      }else if(pose==='relaxed'){
        arm([0,1.6,-3],[-6,28,11],23,[-7,0,-4])
        finger=-.38
      }else if(pose==='reach'){
        arm([-3,-31,0],[-8,-87,-5],25,[-8,0,-4])
        finger=-.75
      }else if(pose==='squat'){
        arm([0,-8,-17],[-18,-17,-83],17,[-19,0,2])
        finger=-.56
      }else if(pose==='stride'){
        if(s>0){
          arm([0,1,5],[5,23,18],21,[-7,0,0])
        }else{
          arm([0,1,-5],[-14,25,-14],8,[-9,0,-5])
        }
      }else if(pose==='contrapposto'){
        if(s>0){
          arm([0,0,0],[-7,23,7],15,[-10,0,0])
        }else{
          arm([0,3,-4],[-7,25,8],24,[-6,0,-6])
        }
        finger=-.21
      }
      if(finger){
        for(const [name,bends] of [['pinky',[12,20,4]],['ring',[18,25,5]],['middle',[15,20,4]],['index',[10,15,3]]]){
          for(let i=0;i<3;i++)set(name+'_0'+(i+1)+side,0,0,bends[i]*finger)
        }
      }
    }
    legs(rest,d,id==='sitting'?id:pose,options.feet)
    if(template)for(const [offset,xyz] of template.rotations){
      for(let i=0;i<3;i++)d[offset+i]+=xyz[i]
    }
    if(options.amount!==undefined)for(let i=0;i<d.length;i++)d[i]*=options.amount
    // Retargeted frames may include root motion and translated effectors.
    for(const [name,offset] of Object.entries(options.poseOffsets??{})){
      if(!Object.hasOwn(indices,name))continue
      const k=indices[name]
      for(let i=0;i<3;i++){d[k+i]+=offset[i];d[k+6+i]+=offset[3+i]}
    }
    // Optional local [x,y,z] adjustments in degrees, keyed by DNA joint name.
    for(const [name,a] of Object.entries(options.angles??{})){
      if(indices[name]===undefined)continue
      const k=indices[name]+3
      for(let i=0;i<3;i++)d[k+i]+=(a[i]??0)*rad
    }
  }
}

