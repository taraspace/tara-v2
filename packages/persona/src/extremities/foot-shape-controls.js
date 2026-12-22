// Zero is the neutral multiplier, so older saves need no migration and a
// mirrored foot can opt out of an inherited setting with an explicit zero.
export const gapKeys=['toeGap12','toeGap23','toeGap34','toeGap45']
export function gapFactor(c,i){
  return c?Math.min(2,Math.max(.25,(1+.01*c.toeGapScale)*(1+.01*c[gapKeys[i]]))):1
}
export function addFootShapeControls(shape){
  const prop=(id,label,min=-100,max=100)=>shape('Feet','Proportions',id,label,min,max)
  prop('footFat','Body fat')
  prop('anklePadding','Ankle padding')
  prop('heelPadding','Heel fullness')
  prop('ballPadding','Ball fullness')
  prop('toeBaseFullness','Toe base fullness',0,100)
  prop('littleToeCurve','Little toe curve',0,100)
  prop('toesLength','All toe lengths',-15,15)
  prop('toesFullness','All toe widths and depths',-15,15)
  prop('toesPulp','All tip pads',-20,25)
  const gap=(id,label)=>shape('Feet','Toe gaps',id,label,-75,100)
  gap('toeGapScale','All gaps')
  gapKeys.forEach((id,i)=>gap(id,['Big and second','Second and third','Third and fourth','Fourth and little'][i]))
}
