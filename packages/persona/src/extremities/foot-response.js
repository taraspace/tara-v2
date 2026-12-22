// Percentages are stored per side alongside toe gestures. Unlike a pose,
// these describe how the foot responds and survive a change of keyframe.
const pads='Plantar response',spring='Toe springs',individual='Individual springs'
export const responseControls=[
  [pads,'padResponse','Pressure deformation',0,100],
  [pads,'heelSoftness','Heel softness'],
  [pads,'ballSoftness','Ball softness'],
  [pads,'tipSoftness','Toe pad softness'],
  [pads,'padSpread','Sideways bulge'],
  [pads,'padRecovery','Recovery'],
  [pads,'soleFriction','Floor friction'],
  [spring,'toeSpring','Spring response',0,100],
  [spring,'restCurl','Resting curvature',40,100],
  [spring,'springStiffness','Stiffness'],
  [spring,'springDamping','Damping'],
  ...['bigtoe','indextoe','middletoe','ringtoe','littletoe'].map((name,i)=>
    [individual,name+'RestCurl',['Big toe','Second toe','Third toe','Fourth toe','Little toe'][i]])
].map(([group,id,label,value=100,max=200])=>({
  area:'Feet',kind:'response',group,id,label,default:value,min:0,max,unit:'%',step:1
}))
export const responseDefaults=Object.fromEntries(responseControls.map(c=>[c.id,c.default]))
export const padControls=responseControls.filter(c=>c.group===pads)
