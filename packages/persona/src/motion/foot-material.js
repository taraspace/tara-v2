// Plate color and sheen are applied after deformation. Keep them out
// of the physical take key and bind them back when a sample is shown.
const finish=/^(?:(?:toe|finger)Plate(?:Red|Green|Blue|Tint|Gloss|Ivory|Translucency|Satin|Sheer|Cool)|(?:big|index|middle|ring|little)toeNailPolish)$/
function physical(record){
  const result={...record}
  for(const id in result)if(finish.test(id))delete result[id]
  return result
}
export function footMotionInputs(digits){
  if(!digits)return digits
  const result=physical(digits)
  for(const side of ['left','right'])if(digits[side])result[side]=physical(digits[side])
  return result
}
export function displayFootFrame(frame,digits){
  if(!frame?.footsie||!frame.digits)return frame
  const pose=frame.digits
  return {...frame,digits:{...digits,...pose,
    left:{...digits.left,...pose.left},right:{...digits.right,...pose.right}}}
}
