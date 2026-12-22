import reference from './asian.pose.json' with {type:'json'}
import kawaii from './kawaii.pose.json' with {type:'json'}

// All entries use the rig's local XYZ axes in degrees. Mirrored limb
// frames accept the same local angles on both sides. User offsets are
// applied independently after the composed template has been scaled.
// Preserve the original reference stance. A second stance brings the
// knees slightly closer under the hips while keeping the ankles aligned.
const fitted=structuredClone(reference)
fitted.label='Petite · Fitted'
fitted.shortLabel='Fitted T'
fitted.bilateral.thigh[1]+=1.55
fitted.bilateral.calf[1]-=2.95
fitted.bilateral.foot[1]+=1.4
const sitting={
  label:'Sitting',base:'relaxed',
  joints:{
    spine_01:[-1.13, 4.87, -0.05],
    spine_02:[-0.7, 5.96, -1.04],
    spine_03:[0.16, 5.0, -1.99],
    spine_04:[0.49, 2.96, -2.99],
    spine_05:[0.31, 1.98, -1.99],
    neck_01:[15.07, -4.15, 1.31],
    neck_02:[13.91, -3.33, 0.28],
    head:[16.88, -7.29, 0.96],
    clavicle_l:[-0.04, 4.08, -4.66],
    upperarm_l:[-1.36, -30.07, -9.34],
    lowerarm_l:[6.39, -1.75, 9.0],
    hand_l:[19.94, 13.94, -72.18],
    thumb_01_l:[4,-26,-4],
    thumb_02_l:[0,0,-5],
    index_01_l:[0,0,-5],middle_01_l:[0,0,-1],
    ring_01_l:[0,0,-3],pinky_01_l:[0,0,-6],
    clavicle_r:[-0.23, 6.01, -5.57],
    upperarm_r:[23.69, -9.49, -28.87],
    lowerarm_r:[-5.66, 0.3, -32.2],
    hand_r:[60.05, 26.04, -13.5],
    thumb_01_r:[2,-17,-2],
    index_01_r:[0,-6,2],middle_01_r:[0,-2,3],
    ring_01_r:[0,3,4],pinky_01_r:[0,6,4],
    index_02_r:[0,0,6],middle_02_r:[0,0,7],
    ring_02_r:[0,0,8],pinky_02_r:[0,0,8]
  }
}
export const templates={asianReference:reference,asianFitted:fitted,kawaii,sitting}
export function templateFor(id){
  return Object.hasOwn(templates,id)?templates[id]:null
}
export function templateRotations({posture={},bilateral={},joints={}}){
  const rotations={...posture}
  for(const [bone,angles] of Object.entries(bilateral)){
    rotations[bone+'_l']=angles
    rotations[bone+'_r']=angles
  }
  return {...rotations,...joints}
}
