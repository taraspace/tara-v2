// The public IDs stay fixed across old projects. A shared left/right input
// needs only one representative in a symmetric solve.
export function measurementPlan(contours){
  const stage=(ids,...parts)=>[ids.map(id=>contours[id].name),parts]
  return [
    stage([0,27,28,29],'global'),
    stage([4,5,6,7,8],'pelvis','spine_03','joint_pelvis','joint_spine_03','gluteus','groin','joint_calf_l','joint_thigh_l'),
    stage([1,2,3,14,20,21,23],'spine_04','shoulders','joint_shoulders'),
    stage([15,16,17,18,19,25],'elbow_l','bicep_l','forearm_l','wrist_l','joint_upperarm_l','joint_lowerarm_l'),
    stage([11,12,13],'thigh_l','knee_l','calf_l'),
    stage([9,10,24],'neck_01'),
    stage([26],'hand_l','joint_hand_l')
  ]
}
