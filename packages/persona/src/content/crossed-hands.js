import {applyHands} from '../extremities/hand-presets.js'
import {builtInHands} from './hand-presets.js'

// The paired pose is calibrated on Petite. Open it as a separate draft
// so a library click never replaces another character or its scene.
export function crossedHands(state){
  state.name='Crossed hands'
  state.pose='a'
  state.angles={
    clavicle_l:[2.94643,3.29374,-15.88158],upperarm_l:[50.88985,24.17258,-37.68556],
    lowerarm_l:[-19.14691,.8523,-19.14136],hand_l:[21.55191,-17.71284,-34.33207],
    clavicle_r:[5.54572,5.66378,-10.42193],upperarm_r:[46.76884,21.58093,-43.60257],
    lowerarm_r:[-12.43015,2.39193,24.31828],hand_r:[37.70834,-1.46047,-22.25416]
  }
  Object.assign(state.look,{
    clothing:false,skin:'#eed9db',skinSaturation:55,skinLibrary:'porcelain',skinTileTint:0,
    skinBodyDefinition:34,skinSpecular:64,skinRoughness:38,skinOil:44,skinGloss:51,skinScatter:76,
    skinMottle:52,skinBlood:20,skinIndirectAO:70,nailTint:50,nailColor:'#dfadb8',light:'daylight',
    lightAngle:76.9269,keyPower:84.1457,keyShadow:100,keyWarmth:0,keyElevation:40.7869,edgePower:1.2262,
    ambientPower:6.4942,fillPower:95.5121,exposure:0,keyDistance:49.6835,keySpot:true,
    keyTarget:[-.104791,.988036,.305599],keyCone:35.2605,keyFeather:8.7933,keyColor:'#eefffe',
    ambientColor:'#6fdeff',skinTileBump:52,skinTileRough:59,skinNormal:58,polishPower:100,polishAngle:11,
    polishElevation:5,polishSize:100,fillSpot:true,fillColor:'#ff9f8a',fillDistance:93.4428,
    fillTarget:[.144457,.959293,.219663],fillAngle:24.2926,fillElevation:24.6298,fillCone:45.3079,
    fillFeather:24.8261,skinShadow:60,keyDiameter:28,rimIndependent:true,rimAngle:-54.4468,
    rimElevation:-31.7264,rimPower:11.3157,rimColor:'#ff6648',polishStrip:true,backdrop:'#030304',
    floor:false
  })
  // A vertical gate keeps the same framing with either inspector open.
  state.camera={focal:42.941243,near:.8}
  state.viewpoint={
    crop:'handPair',side:'both',gate:236/419,depth:.116439,
    position:[.0881941,1.0577825,.8201128],target:[-.0979626,.9532298,.3092388],
    up:[.1438088,.9579118,-.2484432]
  }
  return applyHands(state,builtInHands[0].identity,'both',{pose:true})
}
