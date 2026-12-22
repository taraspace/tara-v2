import {captureHands} from '../extremities/hand-presets.js'

// Local editor controls in the mirrored joint frames. Keep the arm pose,
// viewpoint, light and global complexion separate from this identity.
const proportions={
  palmWidth:-.214,palmDepth:-17.931,wristWidth:-3.256,wristDepth:-15,knuckleHeight:1.15,thumbWidth:-10.498,
  thumbLength:-6.919,thumbDepth:-13.819,indexLength:7.429,indexDepth:-18,middleLength:23.921,
  ringLength:23.693,palmLength:15.829,thenar:-2.914,hypothenar:-1.94,fingerSpacing:.528,
  thumbPlacement:-.221,thumbReach:-1.462,thumbIpPosition:1.675,thumbOffset:2.147,indexOffset:-.728,
  middleOffset:-.68,middlePad:-.018,ringPad:.003,wristSupport:100
}
const enamel={
  fingerPlates:100,fingerPlateEdge:7,fingerPlateTaper:28,fingerPlateGloss:17,fingerPlateTint:48,
  fingerPlateRed:224,fingerPlateGreen:175,fingerPlateBlue:204,fingerPlateSheer:74,fingerPlateFold:-31,
  fingerPlateArch:10,fingerPlateCurve:0,fingerPlateCool:37,thumbNailWidth:20
}
const left={
  thumbTaper:-8.476,indexWidth:-7.432,indexTaper:-6.167,middleWidth:-7.401,middleTaper:-9.945,
  middleDepth:-16.059,ringWidth:-8.701,ringTaper:-10.436,ringDepth:-15.401,pinkyWidth:2.582,
  pinkyLength:8.038,pinkyTaper:7.974,pinkyDepth:-12.185,thumbBase:11.18,thumbSpread:-13.624,
  thumbRoll:-21.783,thumbMcp:-12.515,thumbIp:-6.799,indexBase:2.289,indexMcp:6.095,indexPip:12.015,
  indexDip:1.046,indexSpread:3.919,indexRoll:-5.815,middleBase:.947,middleMcp:19.257,middlePip:14.269,
  middleDip:.438,middleSpread:5.673,middleRoll:-2.897,ringBase:-2.671,ringMcp:8.568,ringPip:16.899,
  ringDip:11.069,ringSpread:8.992,ringRoll:-.679,pinkyBase:-5,pinkyMcp:-1.276,pinkyPip:1.445,pinkyDip:6.043,
  pinkySpread:12,pinkyRoll:5.848,fingerSpread:-35,thumbShaftWidth:-4.675,thumbJointWidth:-.164,
  thumbPad:-.915,indexPipPosition:1.014,indexDipPosition:2.297,indexShaftWidth:-5.298,
  indexJointWidth:-6.148,indexDistalJointWidth:-1.28,indexJointBias:.073,indexPad:-.463,
  middlePipPosition:-5,middleDipPosition:-4.48,middleShaftWidth:-6.018,middleJointWidth:-5.226,
  middleDistalJointWidth:-3.995,middleJointBias:2.742,ringPipPosition:1.306,ringDipPosition:-4.89,
  ringShaftWidth:-8.377,ringJointWidth:-2.639,ringDistalJointWidth:-4.068,ringJointBias:2.312,
  ringOffset:.606,pinkyPipPosition:3.446,pinkyDipPosition:2.347,pinkyShaftWidth:-13.253,pinkyJointWidth:-16,
  pinkyDistalJointWidth:-5.326,pinkyJointBias:3.813,pinkyOffset:.172,pinkyPad:-.019,thumbNailEdge:-2.728,
  indexNailEdge:-1.421,middleNailEdge:-1.573,ringNailEdge:-3.623,pinkyNailEdge:-3.42,thumbNailLength:9.892,
  thumbNailTaper:15.658,thumbNailRoot:-.165,indexNailLength:12.559,indexNailWidth:-13.661,
  indexNailTaper:-4.48,middleNailLength:9.469,middleNailWidth:4.887,middleNailTaper:5.562,
  middleNailRoot:1.365,ringNailLength:20,ringNailWidth:3.884,ringNailTaper:19.641,ringNailRoot:2.676,
  pinkyNailWidth:-14,pinkyNailTaper:50,pinkyNailRoot:2.804,indexNailRoot:1.032,pinkyNailLength:19.94,
  thumbNailShoulder:-6.87,indexNailShoulder:-8.221,middleNailShoulder:-4.96,ringNailShoulder:-.766,
  pinkyNailShoulder:-1
}
const right={
  thumbTaper:-11.673,indexWidth:-6.983,indexTaper:-8.042,middleWidth:-6.543,middleTaper:-11.163,
  middleDepth:-15.279,ringWidth:-9.466,ringTaper:-15.595,ringDepth:-15.213,pinkyWidth:-11.64,
  pinkyLength:9.03,pinkyTaper:-11.973,pinkyDepth:-17.192,thumbBase:5.83,thumbSpread:-4.824,
  thumbRoll:-22.936,thumbMcp:-1.673,thumbIp:-9.953,indexBase:5.871,indexMcp:.008,indexPip:11.755,
  indexDip:-4.96,indexSpread:-5.577,indexRoll:-7.467,middleBase:3.402,middleMcp:12.919,middlePip:21.375,
  middleDip:-5.712,middleSpread:-3.379,middleRoll:4.883,ringBase:.14,ringMcp:12.26,ringPip:20.768,
  ringDip:-2.98,ringSpread:3.572,ringRoll:6.55,pinkyBase:-1.6,pinkyMcp:-3.602,pinkyPip:29.623,
  pinkyDip:-.554,pinkySpread:6.37,pinkyRoll:12,thumbShaftWidth:-3.63,thumbJointWidth:-3.191,thumbPad:-.036,
  indexPipPosition:1.323,indexDipPosition:2.353,indexShaftWidth:-3.818,indexJointWidth:-1.121,
  indexDistalJointWidth:4.345,indexJointBias:-5.317,indexPad:-.253,middlePipPosition:-4.821,
  middleDipPosition:-4.548,middleShaftWidth:-6.503,middleJointWidth:-3.429,middleDistalJointWidth:-3.526,
  middleJointBias:.699,ringPipPosition:.059,ringDipPosition:-4.986,ringShaftWidth:-8.039,
  ringJointWidth:-1.525,ringDistalJointWidth:-2.685,ringJointBias:2.432,ringOffset:.647,
  pinkyPipPosition:3.16,pinkyDipPosition:2.079,pinkyShaftWidth:-7.339,pinkyJointWidth:-4,
  pinkyDistalJointWidth:-7.308,pinkyJointBias:3.246,pinkyOffset:.448,pinkyPad:-.134,thumbNailEdge:-2.484,
  indexNailEdge:-2.295,middleNailEdge:-.878,ringNailEdge:-2.824,pinkyNailEdge:.199,thumbNailLength:15,
  thumbNailTaper:39,thumbNailRoot:1.253,indexNailLength:20,indexNailWidth:-4.185,indexNailTaper:-5.977,
  middleNailLength:.367,middleNailWidth:-10.946,middleNailTaper:-31.483,middleNailRoot:2.095,
  ringNailLength:15.054,ringNailWidth:-7.625,ringNailTaper:.694,ringNailRoot:1.855,pinkyNailWidth:-20,
  pinkyNailTaper:12,pinkyNailRoot:3.181,indexNailRoot:-.397,pinkyNailLength:-9.06,thumbNailShoulder:4,
  indexNailShoulder:-2.412,middleNailShoulder:-3.491,ringNailShoulder:-10.012,pinkyNailShoulder:-14,
  thumbWebDepth:2.2
}
const tone={
  mcpWarmth:72,pipWarmth:115,dipWarmth:88,cuticleWarmth:36,tipWarmth:48,veinColor:105,veinRelief:6,
  veinWidth:157,veinPattern:73,tendon:108,tendonFlex:56,cushion:17,knuckle:126,tendonLight:37,
  knuckleSheen:130,lightness:-9,saturation:-10,cool:11,pigment:54,wrinkles:13,roughness:13,ridge:94,
  distalRidge:44,knuckleLight:2,knuckleContrast:82,webFlush:55,thumbWarmth:112,thumbLight:-55,blanch:93,
  webScatter:100
}

export const builtInHands=[{
  id:'tapered-almond',name:'Tapered almond',
  description:'Slender fingers, defined knuckles and sheer pink nails.',
  identity:captureHands({
    digits:{...proportions,...enamel,left,right},
    look:{handDetail:{left:tone,right:{...tone,
      mcpWarmth:65,pipWarmth:110,dipWarmth:99,veinColor:107,veinWidth:142,veinPattern:80,knuckle:132,
      tendonLight:35,knuckleSheen:108,lightness:8,saturation:-13,cool:13,roughness:7,ridge:110,
      distalRidge:98,knuckleLight:0,knuckleContrast:52,webFlush:100,thumbWarmth:95,thumbLight:75,blanch:132,
      webScatter:118
    }}}
  })
}]
