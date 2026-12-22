import {silver,necklace,charm} from './pendant-chain.js'
export {finish,clearance} from './pendant-chain.js'

export const regions={
  whole:silver('Long chain',{offset:6,length:100,fine:false}),
  short:silver('Short chain',{},'#c8b9a8'),middle:silver('Beadwork'),charm:silver('Cross and drops',{},'#f3ede3')
}

export function cut(b,body,frame,item){
  const chain=necklace(b,body,frame,item)
  if(item.regions.whole.fit.fine){
    chain('short',33,152,.31,1.64)
    const {loop,bar,stone}=charm(b,chain('whole',80,164,.32,1.12,30))
    loop(1.6,1.74,.42,true)
    loop(4.5,1.7,.52)
    stone(7.3,1.8,2.05)
    bar(0,18,2.35,21,2.04)
    bar(0,14.4,17.6,2.44,2.15)
    for(const x of [-8.8,-5.9,-3,0,3,5.9,8.8])stone(14.4,1.34,1.4,x,.68,'middle')
    for(const y of [11.4,17.4,20.4,23.4,26.4,29.4])stone(y,1.27,1.42,0,.65,'middle')
  }else{
    chain('short',37,56,.85,1.78)
    const beads=charm(b,chain('middle',66,132,.47,1.34,13))
    beads.loop(1.7,1.8,.5,true)
    beads.stone(5.6,2.5,2.5)
    for(const x of [-2.35,2.35])beads.stone(9.4,2.4,2.6,x)
    beads.stone(11.6,2,2)
    const {loop,bar,stone}=charm(b,chain('whole',92,164,.34,1.09,24))
    loop(1.8,2.05,.55,true)
    loop(5,1.7,.52)
    bar(0,15,2.55,18.6,2.1)
    bar(0,12,14.5,2.45,2.3)
    stone(12,1.76,1.76)
  }
}
