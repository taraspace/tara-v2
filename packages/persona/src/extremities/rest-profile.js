// Resting movement belongs to the character, separate from a keyed pose.
// The lift tool previews the same defaults before opting into clip motion.
export function restProfile(digits,side){
  const p=digits?.[side]?.relax
  const limit=(v,lo,hi,fallback)=>Number.isFinite(v)?Math.max(lo,Math.min(hi,v)):fallback
  // Close-set toes and deeper webs leave less room for adjacent toes
  // to swing past one another. Temper the suggested curl only. Authored
  // angles, including explicit zeros, still take precedence.
  const value=(key,max)=>limit(digits?.[side]?.[key]??digits?.[key],0,max,0)/max
  const closure=Math.max(value('toePacking',100),value('toeGather',100))
  const reserve=1+closure*(1+value('toeWebDepth',7))
  return {
    enabled:p?.enabled===true,
    curl:[4,16,24,28,14].map((v,i)=>limit(p?.curl?.[i],-20,i===4?37:42,v/reserve)),
    tip:limit(p?.tip,0,100,45)
  }
}
