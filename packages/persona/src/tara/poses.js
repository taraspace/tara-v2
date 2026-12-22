// Pose presets for the Tara body. World axes: +x the figure's left, +y up, +z the way it faces.
// `aim` points a limb in a world direction, whatever its parents do; `turn` is degrees on top of the parent,
// `flat` keeps a foot level on the floor, turned by that many degrees.

// The joint each aimed bone points at.
export const aimAt = {};
for (const side of ['L', 'R']) Object.assign(aimAt, {
  [`upperarm01.${side}`]: `lowerarm01.${side}`, [`lowerarm01.${side}`]: `wrist.${side}`,
  [`upperleg01.${side}`]: `lowerleg01.${side}`, [`lowerleg01.${side}`]: `foot.${side}`,
});

const arms = (upper, lower = upper) => ({
  'upperarm01.L': upper, 'upperarm01.R': [-upper[0], upper[1], upper[2]],
  'lowerarm01.L': lower, 'lowerarm01.R': [-lower[0], lower[1], lower[2]],
});
const legs = (upper, lower = upper) => ({
  'upperleg01.L': upper, 'upperleg01.R': [-upper[0], upper[1], upper[2]],
  'lowerleg01.L': lower, 'lowerleg01.R': [-lower[0], lower[1], lower[2]],
});
const down = arms([0.22, -1, 0]);
const flat = (left = 0, right = 0) => ({ 'foot.L': left, 'foot.R': right });

export const presets = {
  rest: {},
  relaxed: { aim: down },
  t: { aim: arms([1, 0, 0]) },
  wave: {
    aim: { ...down, 'upperarm01.R': [-1, -0.1, 0.1], 'lowerarm01.R': [-0.25, 1, 0.15] },
    turn: { head: [0, 0, 8] },
  },
  step: {
    aim: {
      'upperleg01.L': [0.05, -0.85, 0.5], 'lowerleg01.L': [0.03, -1, 0.05], 'upperleg01.R': [-0.05, -0.93, -0.36], 'lowerleg01.R': [-0.03, -0.85, -0.5],
      'upperarm01.L': [0.2, -0.95, -0.35], 'upperarm01.R': [-0.2, -0.95, 0.35],
    },
  },
  mountain: { flat: flat(), aim: { ...arms([0.2, 1, 0], [-0.1, 1, 0]), ...legs([-0.04, -1, 0]) } },
  tree: {
    flat: { 'foot.L': 0 },
    aim: {
      ...arms([0.45, 0.9, 0], [-0.55, 0.85, 0]),
      'upperleg01.L': [0.02, -1, 0], 'lowerleg01.L': [0, -1, 0], 'upperleg01.R': [-0.85, -0.52, 0.1], 'lowerleg01.R': [0.95, -0.3, -0.1],
    },
  },
  warrior: {
    flat: flat(75, 0),
    aim: {
      ...arms([1, 0, 0]),
      'upperleg01.L': [0.9, -0.44, 0], 'lowerleg01.L': [0.05, -1, 0], 'upperleg01.R': [-0.6, -0.8, 0], 'lowerleg01.R': [-0.6, -0.8, 0],
    },
  },
  triangle: {
    flat: flat(75, 0),
    turn: { spine05: [0, 0, -28], spine02: [0, 0, -28], neck01: [0, 0, 8] },
    aim: { ...legs([0.55, -0.84, 0]), 'upperarm01.L': [0.1, -1, 0], 'lowerarm01.L': [0.1, -1, 0], 'upperarm01.R': [-0.1, 1, 0], 'lowerarm01.R': [-0.1, 1, 0] },
  },
  chair: {
    flat: flat(),
    turn: { spine05: [18, 0, 0], neck01: [-8, 0, 0] },
    aim: { ...legs([0.03, -0.45, 0.9], [0.02, -0.82, -0.57]), ...arms([0.15, 0.8, 0.6]) },
  },
  dog: {
    flat: flat(),
    turn: { root: [125, 0, 0], head: [-15, 0, 0] },
    aim: { ...arms([0.12, -0.75, 0.65]), ...legs([0.1, -0.78, -0.62]) },
  },
  seat: {
    aim: {
      'upperleg01.L': [0.75, -0.15, 0.65], 'upperleg01.R': [-0.75, -0.15, 0.65], 'lowerleg01.L': [-0.95, -0.1, 0.25], 'lowerleg01.R': [0.95, -0.12, 0.3],
      ...arms([0.35, -0.9, 0.2], [0.1, -0.45, 0.9]),
    },
  },
};
