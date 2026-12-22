// A single parameter may rotate multiple twist joints or translate several
// vertebrae. Derive the mapping from the original sparse rig transformation.
const axes = ['tx', 'ty', 'tz', 'rx', 'ry', 'rz', 'log2Scale']
const ranges = [
  [6, 'Root'],
  [24, 'Spine'],
  [30, 'Head and neck'],
  [40, 'Right arm'],
  [50, 'Left arm'],
  [59, 'Right leg'],
  [68, 'Left leg'],
  [95, 'Right hand'],
  [122, 'Left hand'],
  [130, 'Foot adjustment'],
  [139, 'Proportion adjustment'],
  [154, 'Proportions'],
  [179, 'Right fingers'],
  [204, 'Left fingers'],
]

export function describeRig(data) {
  const { parameterNames, limits, jointNames, paramRow, paramCol, paramData } = data
  const out = parameterNames.map((name, index) => {
    const min = limits[2 * index],
      max = limits[2 * index + 1]
    const group = ranges.find(([end]) => index < end)[1]
    const unit =
      index < 3
        ? 'dm'
        : index < 130 || index === 151
        ? 'rad'
        : index === 144 || index === 145
        ? 'log2'
        : 'coefficient'
    return { index, name, group, unit, min, max, locked: min === max, targets: [] }
  })
  for (let i = 0; i < paramData.length; i++) {
    const row = paramRow[i],
      joint = Math.floor(row / 7)
    out[paramCol[i]].targets.push(
      Object.freeze({
        joint,
        name: jointNames[joint],
        axis: axes[row % 7],
        factor: paramData[i],
      })
    )
  }
  for (const control of out) {
    Object.freeze(control.targets)
    Object.freeze(control)
  }
  return Object.freeze(out)
}
