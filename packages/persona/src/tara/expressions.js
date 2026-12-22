// Which Tara sliders belong to the face, and ready-made expressions as percentages of the expression units.
export const shapeGroups = ['Head', 'Forehead', 'Eyebrows', 'Eyes', 'Nose', 'Cheek', 'Mouth', 'Chin', 'Ears', 'Neck'];
export const faceGroups = new Set([...shapeGroups, 'Expression']);

const both = (part, move, value) => ({ [`${part}-left-${move}`]: value, [`${part}-right-${move}`]: value });

export const expressionPresets = {
  Neutral: {},
  Smile: { 'mouth-corner-puller': 70, 'mouth-elevation': 20 },
  'Big smile': { 'mouth-corner-puller': 90, 'mouth-open': 45, ...both('eye', 'slit', 35) },
  Sad: { 'mouth-depression': 70, ...both('eyebrows', 'inner-up', 70) },
  Angry: { ...both('eyebrows', 'down', 90), 'mouth-compression': 50, 'nose-compression': 40 },
  Surprised: { ...both('eyebrows', 'up', 80), ...both('eye', 'opened-up', 80), 'mouth-open': 60 },
  Wink: { 'eye-left-closure': 100, 'mouth-corner-puller': 40 },
  Kiss: { 'mouth-pursing': 80, 'mouth-protusion': 50 },
  'Eyes closed': both('eye', 'closure', 100),
};
