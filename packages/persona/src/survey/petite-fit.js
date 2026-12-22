import {dentalSettings} from '../portrait/head-properties.js'
import {petite} from '../content/starter.js'

// Initialize the full fit only for a new Petite project.
// Reopening a save or adding missing torso regions must preserve prior edits.
export function petiteCard(s,recipe=petite){
  s.look.creatorDental=dentalSettings({Whiteness:recipe.whiteness})
  s.look.skinBodyDefinition=recipe.skinBodyDefinition
  // The nine measurements used to fit Petite belong to the starting
  // identity. Leaving them in targets locks the waist, hips and limbs.
  s.sourceRaw=recipe.sourceRaw.slice()
  s.ranges.showMeasurements=false
  s.custom=true
  s.detail=structuredClone(recipe.detail)
  return applyPetiteFit(s)
}

export function applyPetiteFit(s){
  const both=(values,physics)=>({left:{...values},right:{...values},physics})
  s.detail.breasts??=both({lift:9,upper:13,lower:-18,roundness:20},{firmness:55,damping:42,support:38})
  s.detail.glutes??=both({spread:68,turn:57,projection:5.5,roundness:71,upper:-30,lower:-21,lift:10,
    high:-4,dip:3,fold:-36,transition:9},{firmness:54,damping:54,support:25})
  s.look.tailored??=true
  if(['relaxed','asianReference'].includes(s.pose)&&!s.poseOffsets&&!Object.keys(s.angles).length)
    s.pose='asianFitted'
  return s
}
