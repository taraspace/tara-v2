import {silver,necklace,charm} from './pendant-chain.js'
export {finish,clearance} from './pendant-chain.js'

export const regions={
  whole:silver('Long chain',{offset:0,length:100}),
  short:silver('Short chain'),middle:silver('Ring'),charm:silver('Padlock',{},'#eee5d6'),
  recess:silver('Keyhole',{},'#302c29')
}

export function cut(b,body,frame,item){
  const chain=necklace(b,body,frame,item)
  const ring=charm(b,chain('short',51,108,.65,1.7,12),'middle')
  ring.loop(1.5,2.1,.58,true)
  ring.loop(8.7,4.7,.89,false,5.95)
  const {at,loop,bar,stone}=charm(b,chain('whole',80,114,.65,1.26,20))
  loop(1.8,2.3,.65,true)
  loop(6.9,4.1,1.05)
  bar(0,14.4,12.4,16,4)
  // Stamped faceplate. The edges roll into the body of the lock and
  // the shallow transverse crown catches a moving, vertical reflection.
  const cols=13,rows=[-1,-.94,-.82,0,.82,.94,1]
  for(const [j,v] of rows.entries())for(let i=0;i<cols;i++){
    const u=2*i/(cols-1)-1
    const z=1.87+1.04*(1-u*u)*(1-v**12)
    const q=b.vertex('charm',at(5.55*u,14.4+7.4*v,z),u*.00555,v*.0074)
    if(i&&j)b.quad(q-cols-1,q-1,q,q-cols)
  }
  stone(13.2,1.15,1.15,0,2.18,'recess')
  bar(0,15.2,1.1,3.3,.45,2.77,'recess')
}
