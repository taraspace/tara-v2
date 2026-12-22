import {profileOffsets} from '../survey/profile.js'
import {neckSections} from '../survey/neck.js'

export const sculptOffsets={
  ...profileOffsets,
  shoulderSpan:['Shoulder breadth',-36,36],shoulderLevel:['Shoulder height',-40,40],neckLift:['Neck height',-22,22],
  ...Object.fromEntries(neckSections.map(([id,label,max,,min=-max])=>[id,[label,min,max]])),
  sternalDrop:['Sternum position',-16,16],pelvisLift:['Pelvis height',-24,24],pelvicSpan:['Pelvis breadth',-26,26],
  calfLength:['Shin length',-40,40],headWidth:['Head breadth',-18,18],headDepth:['Head depth',-18,18],headHeight:['Head height',-18,18],
  palmDepth:['Palm thickness',-6,6],heelWidth:['Heel breadth',-12,12],ballDepth:['Forefoot depth',-9,9],
  innerAnkle:['Inner ankle',-8,8],outerAnkle:['Outer ankle',-8,8],forefoot:['Forefoot breadth',-14,14]
}
