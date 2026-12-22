// Defaults solely for reading older projects with authored section edits.
export const legacyDetail={
  length:-48,feet:-83,hands:-17,head:51,armProfile:-27,forearmProfile:3,
  balancedShoulders:1,armCap:-17,forearmTaper:-8,wristTaper:17,
  sectionWidth:100,sectionDepth:100,
  // [distance down from crown, width %, depth %, forward shift].
  // Crown distance and forward shift use a scale of 1361 units per body height.
  sections:{units:1361,armOffset:16,
    surface:{bustLift:15,bustSpan:4,bustDepth:-2,bustFill:3,bustSize:-5,
      chestBlend:80,chestSlope:15,bustCurve:6,bustRound:11,hipRound:10,hipBlend:10,
      seatBlend:34,seatLift:14,seatDepth:3,belly:-7,shoulderBlend:59,shoulderSlope:-3,underarm:4,shoulderLine:6,backArc:0,scapula:29,softness:79},
    rows:[
    [0,0,0,15],[180,0,0,15],[235,0,0,16],[305,-2,0,16],
    [350,-14,3,15],[375,-14,4,14],[395,-8,12,15.5],[420,-.5,7,15.5],
    [451,4,-2,15.5],[462,3,-4,14],[480,8,-4,11],[500,1,-7,9],[518,1,-4,7],[541,-3,-9,6],
    [560,-1,-6,8.5],[580,1,-7,13.5],[613,4,.5,17],[642,-4,0,6],
    [673,-.5,0,0],[700,1,6,-5],[745,-10,9,-6],[792,-9,9,-2],
    [850,-3,12,0],[908,-5,9,1],[956,-9,6,4],[1003,-8,5,6],
    [1055,-7,10,5],[1094,-9,14,2],[1140,-14,14,1],[1190,-20,9,1],
    [1225,-22,8,2],[1250,-10,12,1],[1276,14,5,-2],[1303,10,9,-2],[1361,0,0,0]
  ]},
  survey:{shoulderLevel:-34,shoulderSpan:18,neckLift:6.3,neckTransition:1,calfLength:34,pelvisLift:16}
}
