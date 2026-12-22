import {toes} from './controls.js'

export function digitPose(q){
  const c={ballFlex:q[8],archFlex:Math.min(5,Math.max(-2,q[8]*.115)),metatarsalFan:Math.min(1.6,Math.max(0,q[23]*.21)),plantarFolds:88}
  const flex=Math.min(1,Math.max(...toes.map((_,i)=>Math.max(Math.abs(q[9+i])/42,Math.abs(q[14+i])/30))))
  const room=flex*.50*Math.min(1,Math.max(...q.slice(9,19).map(Math.abs))/16)
  const tucked=Math.max(0,Math.min(1,(-q[10]-7)/10))*Math.min(1,Math.max(0,(q[15]-18)/16))
  c.toeFan=-Math.min(58,room*109)
  c.toeCurl=tucked*29
  for(const [i,n] of toes.entries()){
    c[n+'Mtp']=q[9+i]
    c[n+'Ip']=q[14+i]*(i?.88:1)
    if(i)c[n+'Dip']=Math.max(-5,q[14+i]*.32)
    c[n+'Spread']=q[19+i]*.59
    c[n+'Roll']=q[25+i]
  }
  return c
 }
