// Ratios in the neutral head frame. Horizontal coordinates are cheek-span
// fractions. Vertical coordinates run from the eye line to the chin base.
// RF values are approximations read from the supplied 497 x 618 diagram.
export const links=[
  {key:'eyeSpace',name:'Eye spacing',mark:3896,rf:185/387},
  {key:'noseWidth',name:'Nose width',mark:11424,rf:84/387},
  {key:'mouthWidth',name:'Mouth width',mark:6135,rf:134/387},
  {key:'jawWidth',name:'Jaw width',mark:5339,rf:304/387},
  {key:'noseLength',name:'Nose base',mark:17148,vertical:true,rf:142/307},
  {key:'mouthHeight',name:'Lip line',mark:12691,vertical:true,rf:196/307}
]
export const rf=Object.fromEntries(links.map(x=>[x.key,x.rf]))
const mid=(a,b)=>[(a[0]+b[0])/2,(a[1]+b[1])/2]
export function landmarks(point,mirror){
  const pair=id=>[point(mirror(id)),point(id)]
  const outer=pair(3896),inner=pair(4009)
  const eyes=outer.map((p,i)=>mid(p,inner[i]))
  const marks={eyeSpace:eyes}
  for(const {key,mark,vertical} of links.slice(1))marks[key]=vertical?point(mark):pair(mark)
  return {eyes,origin:mid(...eyes),cheeks:pair(9921),chin:point(2977),marks}
}
export function proportions(p,mirror){
  const {cheeks,origin,chin,marks}=landmarks(i=>[p[3*i],p[3*i+1]],mirror)
  const span=a=>a[1][0]-a[0][0]
  const width=span(cheeks),height=origin[1]-chin[1]
  if(!(width>.05&&height>.04))return null
  return Object.fromEntries(links.map(({key,vertical})=>[key,vertical?
    (origin[1]-marks[key][1])/height:span(marks[key])/width]))
}
// Arithmetic mean of the eight local Studio faces. See balance.test.
export const library={eyeSpace:.436035,noseWidth:.269963,mouthWidth:.354774,jawWidth:.872765,noseLength:.391950,mouthHeight:.604480}
