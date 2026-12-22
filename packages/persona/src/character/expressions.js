// The order of shape channels in saved projects and animation clips is fixed.
export const expressionNames=[
  'eyeBlinkLeft','eyeLookDownLeft','eyeLookInLeft','eyeLookOutLeft',
  'eyeLookUpLeft','eyeSquintLeft','eyeWideLeft','eyeBlinkRight',
  'eyeLookDownRight','eyeLookInRight','eyeLookOutRight','eyeLookUpRight',
  'eyeSquintRight','eyeWideRight','jawForward','jawLeft',
  'jawRight','jawOpen','mouthFunnel','mouthPucker',
  'mouthLeft','mouthRight','mouthSmileLeft','mouthSmileRight',
  'mouthFrownLeft','mouthFrownRight','mouthDimpleLeft','mouthDimpleRight',
  'mouthStretchLeft','mouthStretchRight','mouthRollLower','mouthRollUpper',
  'mouthShrugLower','mouthShrugUpper','mouthPressLeft','mouthPressRight',
  'mouthLowerDownLeft','mouthLowerDownRight','mouthUpperUpLeft','mouthUpperUpRight',
  'browDownLeft','browDownRight','browInnerUp','browOuterUpLeft',
  'browOuterUpRight','cheekPuff','cheekSquintLeft','cheekSquintRight',
  'noseSneerLeft','noseSneerRight','tongueOut',
]

export function bindExpressions(controls,actions){
  if(!actions||Object.keys(actions).length!==expressionNames.length)
    throw Error('Incomplete expression calibration.')
  return expressionNames.map(name=>{
    const rows=actions[name],channels={}
    if(!Array.isArray(rows)||!rows.length||rows.length>controls.length)throw Error('Invalid expression '+name)
    for(const row of rows){
      if(!Array.isArray(row)||row.length!==2)throw Error('Invalid expression input.')
      const [id,amount]=row
      if(!Number.isInteger(id)||id<0||id>=controls.length||Object.hasOwn(channels,controls[id])||
         !Number.isInteger(amount)||amount<1||amount>100000)throw Error('Invalid expression input.')
      channels[controls[id]]=amount/100000
    }
    return {name,channels}
  })
}
